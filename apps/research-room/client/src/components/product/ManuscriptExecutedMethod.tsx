import { useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeManuscriptRead, type ManuscriptAdoptionDto, type ManuscriptBlockDto, type ManuscriptReadDto } from "../../api/manuscript-dto.js";
import { decodeManuscriptExecutedMethodPreview, type ManuscriptExecutedMethodPreviewDto } from "../../api/manuscript-executed-method-dto.js";
import { Button } from "../primitives/Button.js";
import { Modal } from "../primitives/Modal.js";

export function ManuscriptExecutedMethod({ projectId, manuscriptId, block, adoption, en, busy, canSave, run, onSaved }: {
  projectId: string;
  manuscriptId: string;
  block: ManuscriptBlockDto;
  adoption: ManuscriptAdoptionDto | null;
  en: boolean;
  busy: boolean;
  canSave: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  onSaved: (draft: ManuscriptReadDto) => void | Promise<void>;
}) {
  const say = (zh: string, english: string) => en ? english : zh;
  const sources = block.resultSources.flatMap(source => {
    const ref = source.ref;
    const method = source.method;
    if (typeof source.sourceId !== "string" || source.status !== "completed" || !method || typeof method !== "object" ||
        !("id" in method) || method.id !== "descriptive-statistics" || !("version" in method) || method.version !== "2.0.0" ||
        !ref || typeof ref !== "object" || !("sourceKind" in ref) || ref.sourceKind !== "analysis-job" ||
        !("runId" in ref) || typeof ref.runId !== "string" || !("output" in ref) ||
        !ref.output || typeof ref.output !== "object" || !("name" in ref.output) || ref.output.name !== "statistics.json") return [];
    return [{ sourceId: source.sourceId, runId: ref.runId }];
  });
  const [open, setOpen] = useState(false);
  const [sourceId, setSourceId] = useState("");
  const [preview, setPreview] = useState<ManuscriptExecutedMethodPreviewDto>();
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>();
  const request = useRef<{ key: string; requestId: string } | undefined>(undefined);
  const opener = useRef<HTMLButtonElement>(null);

  if (block.kind !== "table" || !block.resultMaterialRef || !sources.length) return null;
  const close = () => {
    if (busy) return;
    setOpen(false);
    setPreview(undefined);
    setText("");
    setSourceId("");
    setError(undefined);
    request.current = undefined;
  };
  const load = (selected: string) => run(async () => {
    if (!adoption || !selected) return;
    setSourceId(selected);
    setLoading(true);
    setPreview(undefined);
    setError(undefined);
    try {
      const result = await researchRoomApi.kernel(projectId, "manuscript_executed_method_preview", {
        input: { manuscriptId, revisionId: adoption.revisionId, blockId: block.id, sourceId: selected },
      }, decodeManuscriptExecutedMethodPreview);
      setPreview(result);
      setText(result.suggestedText);
    } catch (failure) { setError(failure); }
    finally { setLoading(false); }
  });
  const show = () => {
    setOpen(true);
    const only = sources.length === 1 ? sources[0] : undefined;
    if (only) void load(only.sourceId);
  };
  const save = () => run(async () => {
    if (!adoption || !preview || !canSave || !sourceId || !text.trim() || preview.existingMethodBlocks.length) return;
    const key = JSON.stringify({ previewHash: preview.previewHash, text, sourceId });
    if (request.current?.key !== key) request.current = { key, requestId: crypto.randomUUID() };
    setError(undefined);
    try {
      const saved = await researchRoomApi.kernel(projectId, "manuscript_executed_method_append", {
        input: { manuscriptId, revisionId: adoption.revisionId, blockId: block.id, sourceId,
          previewHash: preview.previewHash, requestId: request.current.requestId, text },
      }, decodeManuscriptRead);
      setOpen(false);
      await onSaved(saved);
    } catch (failure) { setError(failure); }
  });
  const locate = (blockId: string) => {
    close();
    window.setTimeout(() => {
      const target = window.document.getElementById(`manuscript-block-${blockId}`);
      target?.scrollIntoView({ block: "center" });
      target?.focus();
    }, 0);
  };
  const evidence = preview?.evidence;
  const state = (value: boolean | null) => value === null ? say("无法确定", "Unknown") : value ? say("相同", "Same") : say("不同", "Different");
  const errorCode = error && typeof error === "object" && "code" in error ? String(error.code)
    : error instanceof Error ? error.message : "operation_failed";
  return <>
    <Button ref={opener} variant="quiet" disabled={busy || !canSave || !adoption} onClick={show}>{say("补入本次分析的方法说明", "Add methods for this analysis")}</Button>
    <Modal open={open} title={say("补入本次分析的方法说明", "Add methods for this analysis")}
      closeLabel={say("关闭方法说明预览", "Close methods preview")} onClose={close} returnFocusRef={opener}>
      {sources.length > 1 && <label>{say("选择统计表的运行", "Select the table's run")}
        <select aria-label={say("选择统计表的运行", "Select the table's run")} value={sourceId} disabled={busy}
          onChange={event => { const next = event.target.value; setSourceId(next); setPreview(undefined); if (next) void load(next); }}>
          <option value="">{say("请选择", "Choose a run")}</option>
          {sources.map(source => <option key={source.sourceId} value={source.sourceId}>{source.runId}</option>)}
        </select>
      </label>}
      {loading && <p role="status">{say("正在核对运行与准备记录。", "Checking the run and preparation record.")}</p>}
      {error != null && <p role="alert">{["stale_revision", "review_preview_changed", "source_changed"].includes(errorCode)
        ? say("稿件或来源已变化，请重新打开当前稿并预览。", "The manuscript or source changed. Reload the current manuscript and preview again.")
        : say(`无法核对或保存方法说明（${errorCode}）。`, `Could not verify or save the methods paragraph (${errorCode}).`)}</p>}
      {preview && evidence && <>
        <p>{say("所选运行", "Selected run")} · {preview.source.ref.runId}</p>
        <section>
          <h3>{say("统计规则变了吗？", "Did the statistical rules change?")}</h3>
          <p>{evidence.rulesMatch === null ? say("没有可比较的前次运行。", "No previous run is available for comparison.")
            : evidence.rulesMatch ? say("核对后规则相同。", "The verified rules match.") : say("规则有差异，请查看来源详情。", "The rules differ. See source details.")}</p>
          <p>{say("分组字段", "Group field")} · {evidence.groupField ?? say("无", "None")} · {say("数值字段", "Value field")} · {evidence.valueField}</p>
          <p>{say("缺失处理", "Missing values")} · {evidence.missingRule === "exclude_value_keep_record" ? say("保留记录，数值不计入统计", "Keep the record and exclude the missing value") : evidence.missingRule}</p>
          <p>{say("重复处理", "Duplicates")} · {evidence.duplicatesRule === "keep_all" ? say("均保留", "Keep all") : evidence.duplicatesRule === "subject_group_value_keep_first" ? say("主体、分组和数值相同的记录保留第一条", "Keep the first record with the same subject, group and value") : evidence.duplicatesRule}</p>
        </section>
        <section>
          <h3>{say("这次输入变在哪里？", "What changed in this input?")}</h3>
          <p>{say("观测记录", "Observations")} · {evidence.observationCount} · {say("与前次观测来源", "Compared with previous observations")} · {state(evidence.sameObservations)}</p>
          {evidence.comparison && <p>{say("对照表版本", "Reference table versions")} · {say(`第 ${evidence.comparison.old.reference.version} 版 → 第 ${evidence.comparison.next.reference.version} 版`, `Version ${evidence.comparison.old.reference.version} → version ${evidence.comparison.next.reference.version}`)}</p>}
          {evidence.changesAvailable ? evidence.changes.length ? <><ul>{evidence.changes.map((change, index) => <li key={`${change.key}:${index}`}>{change.key} · {change.before ?? say("未匹配", "Unmatched")} → {change.after ?? say("未匹配", "Unmatched")}{change.truncated ? say("（内容已截短）", " (truncated)") : ""}</li>)}</ul>
            {evidence.changesTruncated && <p>{say(`共 ${evidence.changesCount} 项变化，当前显示前 ${evidence.changes.length} 项。`, `${evidence.changesCount} changes; showing the first ${evidence.changes.length}.`)}</p>}</>
            : <p>{say("对照表映射没有变化。", "No reference mappings changed.")}</p>
            : <p>{say("对照表的变更无法核实。", "Reference changes could not be verified.")}</p>}
        </section>
        <section>
          <h3>{say("本次运行的 Methods 段落", "Methods paragraphs citing this run")}</h3>
          {preview.existingMethodBlocks.length ? preview.existingMethodBlocks.map(item => <article key={item.blockId}>
            <p>{item.text}</p><Button variant="quiet" onClick={() => { locate(item.blockId); }}>{say("定位已有方法段", "Locate existing methods paragraph")}</Button>
          </article>) : <p>{say("本次运行尚无方法段。", "No Methods paragraph cites this run yet.")}</p>}
        </section>
        <details><summary>{say("来源详情", "Source details")}</summary>
          <p>{say("输入版本与执行输出", "Input revision and execution output")}</p><pre>{JSON.stringify(preview.source.ref, null, 2)}</pre>
          <p>{say("准备快照", "Preparation snapshot")}</p><pre>{JSON.stringify(preview.source.preparationCommitment, null, 2)}</pre>
          <p>{say("数值转换与缺失标记", "Numeric conversion and missing markers")}</p><pre>{JSON.stringify({ numericConversion: evidence.numericConversion, missingMarkers: evidence.missingMarkers }, null, 2)}</pre>
          {evidence.comparison && <><p>{say("对照表版本", "Reference revisions")}</p><pre>{JSON.stringify({ old: evidence.comparison.old.reference, next: evidence.comparison.next.reference }, null, 2)}</pre></>}
          <p>{say("直接来源", "Direct sources")}</p><pre>{JSON.stringify(preview.sourceRefs, null, 2)}</pre>
        </details>
        {!preview.existingMethodBlocks.length && <>
          <label>{say("Methods 正文", "Methods text")}<textarea aria-label={say("Methods 正文", "Methods text")} rows={6} value={text} disabled={busy} onChange={event => { setText(event.target.value); }} /></label>
          <p>{say("确认后保存为稿件草稿，再通过 Review 决定是否采纳。", "Confirm to save a manuscript draft, then decide whether to adopt it in Review.")}</p>
          <Button disabled={busy || !canSave || !text.trim()} onClick={() => void save()}>{say("确认并保存方法说明", "Confirm and save methods")}</Button>
        </>}
      </>}
      <Button variant="quiet" disabled={busy} onClick={close}>{say("取消预览", "Cancel preview")}</Button>
    </Modal>
  </>;
}
