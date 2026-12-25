import { useRef, useState } from "react";
import { decodeAnalysisTableJoinComparison, decodeAnalysisTableJoinResultChoices, type AnalysisTableJoinComparisonDto, type AnalysisTableJoinRunChoicesDto } from "../../api/analysis-table-join-dto.js";
import { researchRoomApi } from "../../api/client.js";
import {
  decodeComparisonFigurePreviewResult, decodeFigurePrepareResult, decodeFigureSaveResult, isComparisonFigureDocument, sameFigureSourceRef,
  type ComparisonFigureDocumentDto, type ComparisonFigurePreviewResultDto, type ComparisonFigureSettings, type FigureReadResultDto,
} from "../../api/figure-dto.js";
import type { KernelReviewDto } from "../../api/kernel-dto.js";
import type { ResultsSourceDto } from "../../api/results-dto.js";
import { Button } from "../primitives/Button.js";
import { FigureAssetImage } from "./FigureAssetImage.js";
import { figureGroupIdentityKey, moveFigureGroup } from "./figure-ui-model.js";
import { compareGroupMeanFigureViews, comparisonFigureGroups, comparisonFigureSettings } from "./group-mean-comparison-model.js";

export function GroupMeanComparisonPreview({ preview, en }: { preview: ComparisonFigurePreviewResultDto; en: boolean }) {
  const say = (zh: string, english: string) => en ? english : zh;
  const { spec, plotData, assets } = preview;
  const heading = say("分组均值对照图预览", "Group mean comparison figure preview");
  return <section className="results-figure-preview" aria-label={heading}>
    <h4>{heading}</h4>
    {preview.issues.length > 0 && <ul role="status">{preview.issues.map((issue, index) => <li key={index}>{issue.message}</li>)}</ul>}
    {assets && spec && <FigureAssetImage assets={assets} alt={spec.altText} unavailableLabel={say("图形资产不可用。", "Figure asset unavailable.")} />}
    {spec && <dl className="table-join-comparison-sources">
      {(["old", "new"] as const).map(role => {
        const { ref, sourceId, projection, projectionDigest } = spec.sources[role];
        return <div key={role}><dt>{role === "old" ? spec.oldLabel : spec.newLabel}</dt>
          <dd>{ref.runId} · {ref.jobAttemptId} · {ref.output.name} · <code>SHA-256 {ref.output.digest}</code>
            <details><summary>{say("查看完整来源与统计结果", "Inspect full source and statistics")}</summary>
              <p>{sourceId} · {ref.input ? `${ref.input.artifactId}@${ref.input.revisionId} · ${ref.input.digest} · ` : ""}{projectionDigest}</p>
              <pre>{JSON.stringify({ method: projection.method, preparationCommitment: projection.preparationCommitment ?? null, statistics: projection.statistics }, null, 2)}</pre>
            </details>
          </dd></div>;
      })}
    </dl>}
    {plotData && spec && <div className="manuscript-preview-table-wrap" role="region" tabIndex={0} aria-label={say("分组均值与有效观测数", "Group means and valid observation counts")}>
      <table><thead><tr><th scope="col">{say("组别", "Group")}</th><th scope="col">{spec.oldLabel}</th><th scope="col">{spec.newLabel}</th></tr></thead>
        <tbody>{plotData.rows.map(row => <tr key={row.id}>
          <th scope="row">{row.label}</th>
          {[row.old, row.new].map(side => <td key={side.role}>{side.reason === "group_absent" ? say("未出现", "Absent") :
            side.reason === "no_valid_values" ? say("无有效值 · n=0", "No valid values · n=0") : `${side.rawValue} · n=${side.effectiveN}`}</td>)}
        </tr>)}</tbody>
      </table>
    </div>}
    {spec?.caption && <p>{spec.caption}</p>}
    {spec?.authorExplanation && <p>{spec.authorExplanation}</p>}
  </section>;
}

function previewFromComparison(document: ComparisonFigureDocumentDto): ComparisonFigurePreviewResultDto {
  return { status: "ready", previewHash: document.previewHash, spec: document.spec, plotData: document.plotData, assets: document.assets, issues: [] };
}

export function GroupMeanComparisonRevision({ projectId, initialResult, sources, en, readOnly, busy, perform, onSaved, onReview }: {
  projectId: string;
  initialResult: FigureReadResultDto & { document: ComparisonFigureDocumentDto };
  sources: ResultsSourceDto[];
  en: boolean;
  readOnly: boolean;
  busy: boolean;
  perform: (action: () => Promise<void>) => Promise<void>;
  onSaved: (result: FigureReadResultDto) => void;
  onReview: (review: KernelReviewDto) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [saved, setSaved] = useState<FigureReadResultDto>(initialResult);
  const base = isComparisonFigureDocument(saved.document) ? saved.document : initialResult.document;
  const [settings, setSettings] = useState(() => comparisonFigureSettings(initialResult.document.spec));
  const [preview, setPreview] = useState<ComparisonFigurePreviewResultDto | undefined>(() => previewFromComparison(initialResult.document));
  const [replacement, setReplacement] = useState<{
    side: "old" | "new";
    choices: AnalysisTableJoinRunChoicesDto;
    comparison: AnalysisTableJoinComparisonDto;
    snapshot: { settings: ComparisonFigureSettings; preview: ComparisonFigurePreviewResultDto | undefined };
  }>();
  const [reason, setReason] = useState("");
  const saveOperation = useRef<{ key: string; requestId: string } | null>(null);
  const selectedSourceId = replacement?.side === "old" ? settings.oldSourceId : settings.newSourceId;
  const candidateSource = sources.find(source => source.sourceId === selectedSourceId);
  const availableCandidates = replacement ? replacement.choices.candidates.flatMap(choice => {
    const ref = choice.sourceRef;
    if (!ref || choice.status !== "ready") return [];
    const source = sources.find(item => sameFigureSourceRef(item.ref, ref));
    if (!source || source.sourceId === base.spec[`${replacement.side}SourceId`]) return [];
    return [{ choice, source, ref }];
  }) : [];
  const availableGroups = comparisonFigureGroups(replacement && candidateSource && selectedSourceId !== base.spec[`${replacement.side}SourceId`]
    ? { ...base.spec, sources: { ...base.spec.sources, [replacement.side]: { ...base.spec.sources[replacement.side], projection: candidateSource } } }
    : base.spec);
  const selectedKeys = new Set(settings.groups.map(group => figureGroupIdentityKey(group.identity)));
  const orderedGroups = [...settings.groups, ...availableGroups.filter(group => !selectedKeys.has(figureGroupIdentityKey(group.identity)))];
  const currentSaved = preview?.status === "ready" && preview.previewHash === saved.document.previewHash;
  const changes = preview?.spec && preview.plotData && preview.previewHash !== base.previewHash
    ? compareGroupMeanFigureViews(base, { spec: preview.spec, plotData: preview.plotData }) : undefined;

  const update = (patch: Partial<ComparisonFigureSettings>) => {
    setSettings(current => ({ ...current, ...patch }));
    setPreview(undefined);
  };
  const assertSources = (spec: ComparisonFigurePreviewResultDto["spec"]) => {
    if (!spec) throw Error("source_changed");
    if (spec.oldSourceId !== settings.oldSourceId || spec.newSourceId !== settings.newSourceId) throw Error("source_changed");
    const changedSide = replacement?.side ?? "new", fixedSide = changedSide === "old" ? "new" : "old";
    const fixed = spec.sources[fixedSide], originalFixed = base.spec.sources[fixedSide];
    if (spec[`${fixedSide}SourceId`] !== base.spec[`${fixedSide}SourceId`] ||
        !sameFigureSourceRef(fixed.ref, originalFixed.ref) || fixed.projectionDigest !== originalFixed.projectionDigest) throw Error("source_changed");
    const changed = spec.sources[changedSide], originalChanged = base.spec.sources[changedSide];
    if (spec[`${changedSide}SourceId`] === base.spec[`${changedSide}SourceId`]) {
      if (!sameFigureSourceRef(changed.ref, originalChanged.ref) || changed.projectionDigest !== originalChanged.projectionDigest) throw Error("source_changed");
      return;
    }
    const choice = replacement?.choices.candidates.find(item => item.status === "ready" && item.sourceRef &&
      candidateSource && sameFigureSourceRef(item.sourceRef, candidateSource.ref));
    if (!choice?.sourceRef || !candidateSource || !sameFigureSourceRef(changed.ref, choice.sourceRef) ||
        !sameFigureSourceRef(candidateSource.ref, changed.ref)) throw Error("source_changed");
  };
  const beginReplacement = (side: "old" | "new") => perform(async () => {
    const [result, original] = await Promise.all([
      researchRoomApi.kernel(projectId, "workflow_table_join_result_choices", {
        input: side === "old" ? { resultRef: base.spec.sources.new.ref, fixedSide: "new" } : { resultRef: base.spec.sources.old.ref },
      }, decodeAnalysisTableJoinResultChoices),
      researchRoomApi.kernel(projectId, "workflow_table_join_results_compare", {
        input: { resultRef: base.spec.sources.old.ref, newSourceRef: base.spec.sources.new.ref },
      }, decodeAnalysisTableJoinComparison),
    ]);
    if (!sameFigureSourceRef(original.old.sourceRef, base.spec.sources.old.ref) ||
        !sameFigureSourceRef(original.next.sourceRef, base.spec.sources.new.ref) || original.differences.length) throw Error("source_changed");
    setReplacement({ side, choices: result, comparison: original, snapshot: { settings: structuredClone(settings), preview } });
  });
  const cancelReplacement = () => {
    if (replacement) {
      setSettings(replacement.snapshot.settings);
      setPreview(replacement.snapshot.preview);
    }
    setReplacement(undefined);
  };
  const generate = () => perform(async () => {
    const result = await researchRoomApi.kernel(projectId, "figures_preview", { input: { settings } }, decodeComparisonFigurePreviewResult);
    if (result.spec) assertSources(result.spec);
    setPreview(result);
  });
  const save = () => perform(async () => {
    if (preview?.status !== "ready" || !preview.spec) throw Error("ready_figure_preview_required");
    assertSources(preview.spec);
    const body = { figureId: base.figureId, baseDraftId: saved.document.draftId, settings, previewHash: preview.previewHash,
      ...(replacement ? { replacementSide: replacement.side } : {}) };
    const key = JSON.stringify(body);
    if (saveOperation.current?.key !== key) saveOperation.current = { key, requestId: crypto.randomUUID() };
    const result = await researchRoomApi.kernel(projectId, "figures_save", { input: { ...body, requestId: saveOperation.current.requestId } }, decodeFigureSaveResult);
    if (!isComparisonFigureDocument(result.document) || result.document.figureId !== base.figureId || result.document.previewHash !== preview.previewHash) throw Error("source_changed");
    assertSources(result.document.spec);
    saveOperation.current = null;
    setReplacement(undefined);
    setSaved(result); onSaved(result);
  });
  const prepare = () => perform(async () => {
    if (!currentSaved || saved.adoption || !reason.trim()) throw Error("saved_figure_and_reason_required");
    const { figureId, draftId, previewHash } = saved.document;
    const result = await researchRoomApi.kernel(projectId, "figures_prepare", { input: { figureId, draftId, previewHash, reason: reason.trim(), requestId: crypto.randomUUID() } }, decodeFigurePrepareResult);
    if (result.document.figureId !== figureId || result.document.draftId !== draftId || result.document.previewHash !== previewHash) throw Error("source_changed");
    setSaved(result); onSaved(result); onReview(result.review);
  });
  const fieldLabel = (field: string) => field === "title" ? say("标题", "Title") : field === "caption" ? say("图注", "Caption") : field === "altText" ? say("替代文本", "Alternative text") : say("作者解释", "Author interpretation");
  const displaySide = (side: { rawValue: number | null; effectiveN: number; reason: string | null }) =>
    side.reason === "group_absent" ? say("未出现", "Absent") : side.reason === "no_valid_values" ? say("无有效值 · n=0", "No valid values · n=0") : `${side.rawValue} · n=${side.effectiveN}`;
  const candidateVersion = replacement?.choices.candidates.find(item => item.sourceRef && candidateSource && sameFigureSourceRef(item.sourceRef, candidateSource.ref))?.reference.version;
  const oldVersion = settings.oldSourceId === base.spec.oldSourceId ? replacement?.comparison.old.reference.version : candidateVersion;
  const nextVersion = settings.newSourceId === base.spec.newSourceId ? replacement?.comparison.next.reference.version : candidateVersion;
  const versionLabel = (version: number | undefined) => version === undefined ? "" : say(`第 ${version} 版对照表 · `, `Reference table version ${version} · `);

  return <section className="results-figure-panel" aria-label={say("编辑已保存的分组均值对照图", "Edit saved group mean comparison figure")} aria-busy={busy}>
    <h3>{say("编辑已保存的分组均值对照图", "Edit saved group mean comparison figure")}</h3>
    <p>{say("原图形", "Original figure")} {base.figureId} · {base.draftId} · v{base.version}{saved.adoption ? ` · ${saved.adoption.artifactId}@${saved.adoption.revisionId}` : ""}</p>
    <h4>{say("原图比较的结果", "Results compared in the original figure")}</h4>
    <GroupMeanComparisonPreview preview={previewFromComparison(base)} en={en} />
    {!replacement && <div className="action-row">
      <Button type="button" variant="quiet" disabled={busy || readOnly} onClick={() => void beginReplacement("new")}>{say("更换新版结果", "Replace the new result")}</Button>
      <Button type="button" variant="quiet" disabled={busy || readOnly} onClick={() => void beginReplacement("old")}>{say("更换旧侧基准", "Replace the old baseline")}</Button>
    </div>}
    {replacement && <fieldset disabled={busy || readOnly}>
      <legend>{replacement.side === "old" ? say("更换旧侧基准", "Replace the old baseline") : say("更换新版结果", "Replace the new result")}</legend>
      <p>{replacement.side === "old" ? say("图中新版保持", "The figure's new result remains") : say("图中旧版保持", "The figure's old result remains")} {base.spec.sources[replacement.side === "old" ? "new" : "old"].ref.runId} · SHA-256 {base.spec.sources[replacement.side === "old" ? "new" : "old"].ref.output.digest}</p>
      <label>{replacement.side === "old" ? say("选择已完成且兼容的旧侧 Run", "Choose a completed, compatible old run") : say("选择已完成且兼容的新 Run", "Choose a completed, compatible new run")}
        <select aria-label={replacement.side === "old" ? say("选择已完成且兼容的旧侧 Run", "Choose a completed, compatible old run") : say("选择已完成且兼容的新 Run", "Choose a completed, compatible new run")} value={selectedSourceId} onChange={event => { update(replacement.side === "old" ? { oldSourceId: event.target.value } : { newSourceId: event.target.value }); }}>
          <option value={base.spec[`${replacement.side}SourceId`]}>{replacement.side === "old" ? say("当前旧侧", "Current old result") : say("当前新版", "Current new result")} · {versionLabel(replacement.side === "old" ? replacement.comparison.old.reference.version : replacement.comparison.next.reference.version)}{base.spec.sources[replacement.side].ref.runId} · {base.spec.sources[replacement.side].ref.output.digest.slice(0, 12)}</option>
          {availableCandidates.map(({ choice, source, ref }) => <option key={source.sourceId} value={source.sourceId}>{choice.reference.name} · {say(`第 ${choice.reference.version} 版`, `version ${choice.reference.version}`)} · {choice.runId} · {ref.output.name} · {ref.output.digest}</option>)}
        </select>
      </label>
      {candidateSource && <p>{replacement.side === "old" ? say("所选旧侧输出", "Selected old output") : say("所选新版输出", "Selected new output")} {candidateSource.ref.runId} · {candidateSource.ref.jobAttemptId} · {candidateSource.ref.output.name} · SHA-256 {candidateSource.ref.output.digest}</p>}
      {availableCandidates.length === 0 &&
        <p role="status">{say("暂无其他已完成且兼容的结果。", "No other completed, compatible result is available.")}</p>}
      {Boolean(replacement.choices.unavailable.length) && <p role="status">{say("部分 Run 的来源无法核验。", "Some run sources could not be verified.")}</p>}
      <Button type="button" variant="quiet" onClick={cancelReplacement}>{replacement.side === "old" ? say("取消更换旧侧基准", "Cancel replacing the old baseline") : say("取消更换新版结果", "Cancel replacing the new result")}</Button>
    </fieldset>}
    <fieldset disabled={busy || readOnly}>
      <legend>{say("选择分组与显示顺序", "Select groups and display order")}</legend>
      {orderedGroups.map(group => {
        const key = figureGroupIdentityKey(group.identity), index = settings.groups.findIndex(item => figureGroupIdentityKey(item.identity) === key), selected = index >= 0;
        return <div className="results-figure-group" key={key}>
          <label><input type="checkbox" aria-label={say(`显示分组 ${group.label}`, `Show group ${group.label}`)} checked={selected} onChange={event => {
            update({ groups: event.target.checked ? [...settings.groups, group] : settings.groups.filter(item => figureGroupIdentityKey(item.identity) !== key) });
          }} />{group.label}</label>
          {selected && <span className="action-row"><Button type="button" variant="quiet" disabled={index === 0} aria-label={say(`上移分组 ${group.label}`, `Move group ${group.label} up`)} onClick={() => { update({ groups: moveFigureGroup(settings.groups, key, -1) }); }}>↑</Button>
            <Button type="button" variant="quiet" disabled={index === settings.groups.length - 1} aria-label={say(`下移分组 ${group.label}`, `Move group ${group.label} down`)} onClick={() => { update({ groups: moveFigureGroup(settings.groups, key, 1) }); }}>↓</Button></span>}
        </div>;
      })}
    </fieldset>
    <fieldset disabled={busy || readOnly}>
      <legend>{say("图形文字", "Figure text")}</legend>
      <label>{say("对照图标题", "Comparison figure title")}<input value={settings.title} onChange={event => { update({ title: event.target.value }); }} /></label>
      <label>{say("对照图图注", "Comparison figure caption")}<textarea rows={2} value={settings.caption} onChange={event => { update({ caption: event.target.value }); }} /></label>
      <label>{say("替代文本", "Alternative text")}<textarea rows={2} value={settings.altText} onChange={event => { update({ altText: event.target.value }); }} /></label>
      <label>{say("作者解释", "Author interpretation")}<textarea rows={2} value={settings.authorExplanation} onChange={event => { update({ authorExplanation: event.target.value }); }} /></label>
    </fieldset>
    <div className="action-row"><Button disabled={busy || readOnly || !settings.groups.length || !settings.title.trim() || !settings.altText.trim()} onClick={() => void generate()}>{say("生成图形预览", "Generate figure preview")}</Button></div>
    {preview && preview.previewHash !== base.previewHash && <><h4>{say("这张图比较的结果", "Results compared in this figure")}</h4>
      {preview.spec && <p>{base.spec.oldLabel} · {versionLabel(oldVersion)}{preview.spec.sources.old.ref.runId}<br />
        {base.spec.newLabel} · {versionLabel(nextVersion)}{preview.spec.sources.new.ref.runId}</p>}
      <GroupMeanComparisonPreview preview={preview} en={en} /></>}
    {changes && <section aria-label={say("旧版本与新预览的变化", "Changes between the previous version and new preview")}>
      <h4>{say("旧版本与新预览的变化", "Changes between the previous version and new preview")}</h4>
      <h5>{say("文字变化", "Text changes")}</h5>
      <div className="manuscript-preview-table-wrap" role="region" tabIndex={0} aria-label={say("原图和将保存的文字", "Original and proposed figure text")}>
        <table><thead><tr><th scope="col">{say("文字", "Text")}</th><th scope="col">{say("原图", "Original figure")}</th><th scope="col">{say("将保存", "To be saved")}</th></tr></thead>
          <tbody>{changes.textComparisons.filter(change => change.field === "caption" || change.field === "altText" || change.before !== change.after).map(change =>
            <tr key={change.field}><th scope="row">{fieldLabel(change.field)}</th><td>{change.before || "—"}</td><td>{change.after || "—"}</td></tr>)}</tbody>
        </table>
      </div>
      <p>{say("隐藏的组", "Hidden groups")}: {changes.hiddenGroups.map(group => group.label).join("、") || say("无", "None")}</p>
      <p>{say("新增显示的组", "Newly shown groups")}: {changes.shownGroups.map(group => group.label).join("、") || say("无", "None")}</p>
      <p>{say("分组顺序变化", "Group order changed")}: {changes.orderChanged ? say("是", "Yes") : say("否", "No")}</p>
      {changes.labelChanges.map(change => <p key={figureGroupIdentityKey(change.identity)}>{say("组别标签", "Group label")}: {change.before} → {change.after}</p>)}
      {changes.sourceChanges.map(role => <section key={role} aria-label={role === "old" ? say("本次编辑改变旧侧基准", "This edit changes the old baseline") : say("本次编辑改变新版一侧", "This edit changes the new side")}>
        <h5>{role === "old" ? say("本次编辑改变旧侧基准", "This edit changes the old baseline") : say("本次编辑改变新版一侧", "This edit changes the new side")}</h5>
        <p>{base.spec.sources[role].ref.runId} → {preview?.spec?.sources[role].ref.runId}</p>
      </section>)}
      <div className="manuscript-preview-table-wrap" role="region" tabIndex={0} aria-label={say("旧图与预览的全部绘图数据", "All plotted values in the original and preview")}>
        <table><thead><tr><th scope="col">{say("组别", "Group")}</th><th scope="col">{say("原图旧侧", "Original old")}</th><th scope="col">{say("原图新侧", "Original new")}</th><th scope="col">{say("预览旧侧", "Preview old")}</th><th scope="col">{say("预览新侧", "Preview new")}</th></tr></thead>
          <tbody>{changes.comparisonRows.map(row => <tr key={figureGroupIdentityKey(row.identity)}><th scope="row">{row.label}</th>
            {[row.before?.old, row.before?.new, row.after?.old, row.after?.new].map((side, index) => <td key={index}>{side ? displaySide(side) : say("未显示", "Not shown")}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </section>}
    {preview?.status === "ready" && !currentSaved && <Button disabled={busy || readOnly} onClick={() => void save()}>{say("保存对照图草稿", "Save comparison figure draft")}</Button>}
    <p>{say("已保存图形", "Saved figure")} {saved.document.figureId} · {saved.document.draftId} · v{saved.document.version}{saved.adoption ? ` · ${saved.adoption.artifactId}@${saved.adoption.revisionId}` : ""}</p>
    {!saved.adoption && <><label>{say("图形采纳 Review 理由", "Figure adoption Review reason")}<textarea rows={2} disabled={busy || readOnly} value={reason} onChange={event => { setReason(event.target.value); }} /></label>
      <Button disabled={busy || readOnly || !currentSaved || !reason.trim()} onClick={() => void prepare()}>{say("准备图形正式采纳 Review", "Prepare figure adoption Review")}</Button></>}
  </section>;
}

export function GroupMeanComparisonFigure({ projectId, comparison, sources, en, onReview }: {
  projectId: string;
  comparison: AnalysisTableJoinComparisonDto;
  sources: ResultsSourceDto[];
  en: boolean;
  onReview: (review: KernelReviewDto) => void;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const [open, setOpen] = useState(false);
  const [language] = useState<ComparisonFigureSettings["language"]>(() => en ? "en" : "zh-CN");
  const chartText = (zh: string, english: string) => language === "en" ? english : zh;
  const [settings, setSettings] = useState(() => ({
    title: say("分组均值对照", "Group mean comparison"), caption: "", authorExplanation: "",
    altText: say("同一数轴上的旧版和新版分组均值及各自有效观测数。", "Old and new group means and valid observation counts on a shared axis."),
  }));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<ComparisonFigurePreviewResultDto>();
  const [saved, setSaved] = useState<FigureReadResultDto>();
  const saveOperation = useRef<{ hash: string; requestId: string } | null>(null);
  const old = sources.find(source => sameFigureSourceRef(source.ref, comparison.old.sourceRef));
  const next = sources.find(source => sameFigureSourceRef(source.ref, comparison.next.sourceRef));
  const figureSettings: ComparisonFigureSettings | undefined = old && next ? {
    kind: "group-mean-comparison", language, oldSourceId: old.sourceId, newSourceId: next.sourceId,
    oldLabel: chartText("旧版", "Old"), newLabel: chartText("新版", "New"), precision: 2, ...settings,
    groups: comparison.rows.map(row => row.kind === "overall" ? { label: chartText("总体", "Overall"), identity: { kind: "overall" } } :
      row.kind === "missing" || row.group === null ? { label: chartText("缺失分组", "Missing group"), identity: { kind: "missing" } } :
        { label: row.group, identity: { kind: "value", value: row.group } }),
  } : undefined;
  const perform = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); }
    catch (failure) {
      const code = failure && typeof failure === "object" && "code" in failure ? failure.code : failure instanceof Error ? failure.message : "operation_failed";
      setError(code === "source_changed" ? say("所选来源已变化。请重新比较并预览。", "The selected sources changed. Compare and preview them again.") :
        `${say("对照图操作未完成。", "The comparison figure operation did not complete.")} (${String(code)})`);
    } finally { setBusy(false); }
  };
  const assertSources = (spec: ComparisonFigurePreviewResultDto["spec"]) => {
    if (!spec || !sameFigureSourceRef(spec.sources.old.ref, comparison.old.sourceRef) ||
        !sameFigureSourceRef(spec.sources.new.ref, comparison.next.sourceRef)) throw Error("source_changed");
  };
  const generate = () => perform(async () => {
    if (!figureSettings) throw Error("source_changed");
    setPreview(undefined);
    const result = await researchRoomApi.kernel(projectId, "figures_preview", { input: { settings: figureSettings } }, decodeComparisonFigurePreviewResult);
    if (result.spec) assertSources(result.spec);
    setPreview(result);
  });
  const save = () => perform(async () => {
    if (!figureSettings || preview?.status !== "ready") return;
    assertSources(preview.spec);
    if (saveOperation.current?.hash !== preview.previewHash)
      saveOperation.current = { hash: preview.previewHash, requestId: crypto.randomUUID() };
    const result = await researchRoomApi.kernel(projectId, "figures_save", { input: {
      ...(saved ? { figureId: saved.document.figureId, baseDraftId: saved.document.draftId } : {}),
      settings: figureSettings, previewHash: preview.previewHash, requestId: saveOperation.current.requestId,
    } }, decodeFigureSaveResult);
    if (!isComparisonFigureDocument(result.document) || result.document.previewHash !== preview.previewHash) throw Error("source_changed");
    assertSources(result.document.spec);
    setSaved(result);
  });
  const prepare = () => perform(async () => {
    if (!saved || saved.document.previewHash !== preview?.previewHash || !reason.trim()) return;
    const { figureId, draftId, previewHash } = saved.document;
    const result = await researchRoomApi.kernel(projectId, "figures_prepare", { input: {
      figureId, draftId, previewHash, reason: reason.trim(), requestId: crypto.randomUUID(),
    } }, decodeFigurePrepareResult);
    if (result.document.figureId !== figureId || result.document.draftId !== draftId || result.document.previewHash !== previewHash) throw Error("source_changed");
    onReview(result.review);
  });
  const update = (key: keyof typeof settings, value: string) => {
    setSettings(current => ({ ...current, [key]: value }));
    setPreview(undefined);
  };
  if (!open) return <div className="action-row">
    <Button type="button" variant="quiet" disabled={!figureSettings} onClick={() => { setOpen(true); }}>
      {say("生成分组均值对照图", "Generate group mean comparison figure")}
    </Button>
    {!figureSettings && <p role="status">{say("无法重读两份确切的图形来源。", "The two exact figure sources could not be read.")}</p>}
  </div>;
  const savedPreview = Boolean(saved && saved.document.previewHash === preview?.previewHash);
  return <section className="results-figure-panel" aria-label={say("分组均值对照图", "Group mean comparison figure")} aria-busy={busy}>
    <h4>{say("分组均值对照图", "Group mean comparison figure")}</h4>
    <p>{say("图中显示两次运行各组的均值和有效观测数。组内成员可能随版本变化。图注和解释由作者填写。", "The figure shows each run’s group means and valid observation counts. Group membership may change between runs. Enter your own caption and interpretation.")}</p>
    <fieldset disabled={busy}>
      <legend>{say("图形文字", "Figure text")}</legend>
      <label>{say("对照图标题", "Comparison figure title")}<input value={settings.title} onChange={event => { update("title", event.target.value); }} /></label>
      <label>{say("对照图图注", "Comparison figure caption")}<textarea rows={2} value={settings.caption} onChange={event => { update("caption", event.target.value); }} /></label>
      <label>{say("替代文本", "Alternative text")}<textarea rows={2} value={settings.altText} onChange={event => { update("altText", event.target.value); }} /></label>
      <label>{say("作者解释", "Author interpretation")}<textarea rows={2} value={settings.authorExplanation} onChange={event => { update("authorExplanation", event.target.value); }} /></label>
    </fieldset>
    <div className="action-row"><Button disabled={busy || !figureSettings || !settings.title.trim() || !settings.altText.trim()} onClick={() => void generate()}>
      {say("生成图形预览", "Generate figure preview")}
    </Button></div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {preview && <GroupMeanComparisonPreview preview={preview} en={en} />}
    {preview?.status === "ready" && (savedPreview ? <>
      <label>{say("图形采纳 Review 理由", "Figure adoption Review reason")}<textarea rows={2} disabled={busy} value={reason} onChange={event => { setReason(event.target.value); }} /></label>
      <Button disabled={busy || !reason.trim()} onClick={() => void prepare()}>{say("准备图形正式采纳 Review", "Prepare figure adoption Review")}</Button>
    </> : <Button disabled={busy} onClick={() => void save()}>{say("保存对照图草稿", "Save comparison figure draft")}</Button>)}
  </section>;
}
