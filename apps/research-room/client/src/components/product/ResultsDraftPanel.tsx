import { useEffect, useRef, useState } from "react";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import {
  decodeReview,
  requireLocalValue,
  type KernelReviewDto,
} from "../../api/kernel-dto.js";
import {
  decodeResults,
  decodeResultsComparison,
  decodeResultsSources,
  type ResultsBlockDto,
  resultsBindingRowKey,
  type ResultsComparisonDto,
  type ResultsSourceDto,
  type ResultsViewDto,
} from "../../api/results-dto.js";
import type { MaterialListDto } from "../../api/material-dto.js";
import { Button } from "../primitives/Button.js";
import { resultMetricLabel } from "./ResultsWorkflowPanel.js";
import { OlsComparisonTable, OlsSampleRelation } from "./OlsComparisonTable.js";
import { AnalysisTableJoinAuthorReview } from "./AnalysisTableJoinAuthorReview.js";

function ResultsDiff({ before, after }: { before: string; after: string }) {
  const oldText = Array.from(before),
    newText = Array.from(after);
  let start = 0,
    end = 0;
  while (
    start < oldText.length &&
    start < newText.length &&
    oldText[start] === newText[start]
  )
    start++;
  while (
    end < oldText.length - start &&
    end < newText.length - start &&
    oldText[oldText.length - 1 - end] === newText[newText.length - 1 - end]
  )
    end++;
  return (
    <pre className="kernel-json claim-revision-diff">
      {oldText.slice(0, start).join("")}
      <del>{oldText.slice(start, oldText.length - end).join("")}</del>
      <ins>{newText.slice(start, newText.length - end).join("")}</ins>
      {end ? oldText.slice(-end).join("") : ""}
    </pre>
  );
}
export function ResultsDraftPanel({
  projectId,
  runId,
  candidateId,
  en,
  readOnly,
  materials,
  onReview,
  initialView,
  historicalOnly = false,
}: {
  projectId: string;
  runId: string;
  candidateId: string;
  en: boolean;
  readOnly: boolean;
  materials: MaterialListDto;
  onReview: (r: KernelReviewDto) => void;
  initialView?: ResultsViewDto;
  historicalOnly?: boolean;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  const [view, setView] = useState<ResultsViewDto | undefined>(initialView),
    [blocks, setBlocks] = useState<ResultsBlockDto[]>(initialView?.blocks ?? []),
    [dirty, setDirty] = useState(false),
    [reason, setReason] = useState(""),
    [target, setTarget] = useState(initialView?.comparisonTarget?.artifactId ?? ""),
    [comparison, setComparison] = useState<ResultsComparisonDto | undefined>(initialView?.comparison ? {base:initialView,comparison:initialView.comparison} : undefined),
    [modelChangeConfirmed, setModelChangeConfirmed] = useState(Boolean(initialView?.comparison?.modelChange && initialView.updateBlockIds?.length)),
    [updateIds, setUpdateIds] = useState<string[]>(initialView?.updateBlockIds ?? []),
    [sources, setSources] = useState<ResultsSourceDto[]>(initialView?.sources ?? []),
    [newSource, setNewSource] = useState(initialView?.comparison?.newSource.sourceId ?? ""),
    [updateColumn, setUpdateColumn] = useState<"" | "left" | "right">(initialView?.comparison?.olsColumnChange?.column ?? ""),
    [baseline, setBaseline] = useState(initialView?.comparisonTarget?.revisionId ?? ""),
    [busy, setBusy] = useState(false),
    [authorReviewOpen, setAuthorReviewOpen] = useState(false),
    [authorReviewDirty, setAuthorReviewDirty] = useState(false),
    [error, setError] = useState(""),
    [evidence, setEvidence] = useState<ResultsSourceDto>(),
    [inspectedVersion, setInspectedVersion] = useState<ResultsViewDto>(),
    [before, setBefore] = useState(initialView?.baselineMarkdown ?? "");
  const dirtyRef = useRef(false),
    saveKey = useRef<{ key: string; requestId: string } | null>(null),
    prepareKey = useRef<{ key: string; requestId: string } | null>(null);
  dirtyRef.current = dirty || authorReviewDirty;
  useEffect(() => {
    const leave = (e: Event) => {
      if (dirtyRef.current) {
        e.preventDefault();
        const d = (e as CustomEvent<{ discard?: () => void } | undefined>)
          .detail;
        if (d)
          d.discard = () => {
            dirtyRef.current = false;
          };
      }
    };
    window.addEventListener("sestina-before-navigate", leave);
    return () => {
      window.removeEventListener("sestina-before-navigate", leave);
    };
  }, []);
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(
        `${say("操作未完成，文字与选择已保留。请核对稿件基线、结果身份与预览是否仍有效。", "The operation did not complete; text and selections are retained. Check the manuscript baseline, result identity and preview.")} (${e && typeof e === "object" && "code" in e ? String(e.code) : e instanceof Error ? e.message : "operation_failed"})`,
      );
    } finally {
      setBusy(false);
    }
  };
  const receive = (v: ResultsViewDto) => {
    setView(v);
    setBlocks(v.blocks);
    setDirty(false);
  };
  const load = () =>
    act(async () => {
      const v = await researchRoomApi.kernel(
        projectId,
        "workflow_results_read",
        { input: { runId, candidateId } },
        decodeResults,
      );
      receive(v);
      setBefore(v.baselineMarkdown ?? "");
      setComparison(
        v.comparison ? { base: v, comparison: v.comparison } : undefined,
      );
      setUpdateIds(v.updateBlockIds ?? []);
      setUpdateColumn(v.comparison?.olsColumnChange?.column ?? "");
      setModelChangeConfirmed(Boolean(v.comparison?.modelChange && v.updateBlockIds?.length));
      setTarget(v.comparisonTarget?.artifactId ?? "");
      setBaseline(v.comparisonTarget?.revisionId ?? "");
      setNewSource(v.comparison?.newSource.sourceId ?? "");
      setSources(v.sources);
    });
  const label = (s: string) =>
    ({
      table: say(
        "结果表（完整口径块）",
        "Results table (complete result block)",
      ),
      observation: say("观察结果", "Observations"),
      interpretation: say("解释候选", "Proposed interpretation"),
      limitations: say("局限说明", "Limitations"),
      current: say("当前绑定版本", "Bound result version"),
      verified: say(
        "数值绑定与实际输出一致",
        "Numerical bindings match actual output",
      ),
      replaceable: say("可确定替换", "Deterministic replacement available"),
      review_required: say("需要作者复核", "Author review required"),
      mapping_uncertain: say(
        "映射不确定，需校准",
        "Mapping uncertain; calibrate",
      ),
      needs_calibration: say(
        "用户编辑后待校准",
        "Edited; calibration required",
      ),
      needs_new_result: say("需要新分析结果", "New analysis required"),
      unverified: say(
        "未核验量化或解释",
        "Unverified quantity or interpretation",
      ),
    })[s] ?? s;
  const save = () =>
    act(async () => {
      if (!view) return;
      const input = {
          runId: view.runId,
          candidateId: view.candidateId,
          expectedDraftId: view.draftId,
          edits: blocks.map((b) => ({ blockId: b.id, text: b.text })),
          ...(comparison
            ? {
                comparisonId: comparison.comparison.comparisonId,
                updateBlockIds: updateIds,
                ...(comparison.comparison.modelChange ? { modelChangeConfirmed } : {}),
              }
            : {}),
        },
        key = JSON.stringify(input);
      if (saveKey.current?.key !== key)
        saveKey.current = { key, requestId: crypto.randomUUID() };
      const v = await researchRoomApi.kernel(
        projectId,
        "workflow_results_save",
        { input: { ...input, requestId: saveKey.current.requestId } },
        decodeResults,
      );
      if (!before) setBefore(view.markdown);
      receive(v);
      saveKey.current = null;
    });
  const blockTitle = (block: ResultsBlockDto) => {
    if (view?.localDescriptive && block.id === "descriptive-interpretation") return say("作者说明", "Author explanation");
    if (block.id === "ols-method" || block.id.startsWith("ols-method-")) return `${say("回归方法与样本说明", "Regression method and sample")}${block.id.endsWith("left") ? say(" · 左模型", " · Left model") : block.id.endsWith("right") ? say(" · 右模型", " · Right model") : ""}`;
    if (!block.id.startsWith("ols-term_")) return label(block.kind);
    const termId = view?.bindings.find(binding => block.bindingIds.includes(binding.id) && binding.termId)?.termId;
    return termId ? `${label(block.kind)} · ${termId === "intercept" ? say("截距", "Intercept") : termId.slice(6)}` : label(block.kind);
  };
  const exportCopy = async (ref: {
    artifactId: string;
    revisionId: string;
  }) => {
    const session = await researchRoomApi.kernelSession(),
      reply = await requireLocalValue(desktop()).methods.exportMaterial({
        projectId,
        sessionGeneration: session.sessionGeneration,
        artifactId: ref.artifactId,
        revisionId: ref.revisionId,
        part: "original",
      });
    if (!reply.ok)
      throw new ResearchRoomApiError(
        reply.error?.code ?? "operation_failed",
        "",
        true,
        reply.error?.reasons ?? [],
      );
  };
  const choices = materials.artifacts.filter(
    (a) =>
      !a.tombstone &&
      a.revisions.some(
        (r) =>
          r.id === a.activeRevisionId && Boolean(r.managedMaterial?.results),
      ),
  );
  const tableJoinTarget = view?.comparison?.tableJoin ? view.comparisonTarget : null;
  if (inspectedVersion) return <section data-testid="results-inspected-version" aria-label={say("已采纳 Results 版本", "Adopted Results version")}>
    <p>{say("已采纳版本，只读", "Adopted version, read only")}</p>
    <Button type="button" variant="quiet" onClick={() => { setInspectedVersion(undefined); }}>{say("返回当前 Results 草稿", "Back to current Results draft")}</Button>
    <ResultsDraftPanel projectId={projectId} runId={inspectedVersion.runId} candidateId={inspectedVersion.candidateId}
      en={en} readOnly materials={materials} onReview={onReview} initialView={inspectedVersion} historicalOnly />
  </section>;
  return (
    <section
      className="results-draft"
      aria-label={say(
        "Results 稿件与版本联动",
        "Results manuscript and version updates",
      )}
    >
      {!view && (
        <Button disabled={busy} onClick={() => void load()}>
          {say(
            "打开结果表／Results 编辑",
            "Open results table / Results editor",
          )}
        </Button>
      )}
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      {view && (
        <>
          <h4>{say("可编辑 Markdown Results", "Editable Markdown Results")}</h4>
          <p>
            {say("编辑版本", "Edited version")} {view.version} ·{" "}
            {say(
              "数值及引用关系核验不证明科学解释成立；自由文本的额外量化主张保持未核验。",
              "Numerical and reference checks do not establish scientific interpretation. Additional quantitative claims in free text remain unverified.",
            )}
          </p>
          <details>
            <summary>
              {say(
                "输入、方法、单位与结果来源",
                "Input, method, units and result sources",
              )}
            </summary>
            <pre className="kernel-json">
              {JSON.stringify(
                { sources: view.sources, conditions: view.conditions },
                null,
                2,
              )}
            </pre>
          </details>
          {!!view.sourceStates?.length && (
            <section
              aria-label={say(
                "当前分析依据状态",
                "Current analysis basis state",
              )}
            >
              <h5>
                {say("已绑定结果与当前输入", "Bound results and current input")}
              </h5>
              <ul>
                {view.sourceStates.map((state) => (
                  <li key={state.sourceId}>
                    <strong>
                      {state.status === "current"
                        ? say(
                            "保留所列实际结果",
                            "Retaining the listed actual result",
                          )
                        : state.status === "needs_new_result"
                          ? say(
                              "尚缺对应的新分析结果，依据待更新",
                              "A corresponding new analysis result is required",
                            )
                          : say(
                              "已有另一份实际结果，待明确选择比较",
                              "Another actual result is available; explicitly select it for comparison",
                            )}
                    </strong>
                    <p>{state.reason}</p>
                    <p>
                      {say(
                        "绑定输入版本／当前输入版本",
                        "Bound / current input revision",
                      )}
                      : {state.boundRevisionId} /{" "}
                      {state.currentRevisionId ?? say("未知", "Unknown")}
                    </p>
                  </li>
                ))}
              </ul>
              {view.sourceStates.some(
                (state) => state.status === "needs_new_result",
              ) && (
                <Button
                  onClick={() => {
                    const panel = document.getElementById(
                      "research-workflow-inputs",
                    );
                    if (panel instanceof HTMLDetailsElement) {
                      panel.open = true;
                      panel.scrollIntoView({ block: "start" });
                    }
                  }}
                >
                  {say(
                    "前往已有分析计划与批准入口",
                    "Open the existing analysis planning and approval entry",
                  )}
                </Button>
              )}
            </section>
          )}
          {blocks.map((b) => (
            <fieldset key={b.id} data-result-block={b.id} disabled={busy}>
              <legend>
                {blockTitle(b)} · {label(b.updateStatus)} ·{" "}
                {label(b.bindingStatus)}
              </legend>
              {b.kind === "table" && view.olsComparison && b.bindingStatus === "verified" && b.text === view.blocks.find(old => old.id === b.id)?.text && <OlsComparisonTable comparison={view.olsComparison} en={en} onEvidence={sourceId => { setEvidence(view.sources.find(source => source.sourceId === sourceId)); }} />}
              {b.kind === "table" && !view.olsComparison &&
                b.bindingStatus === "verified" &&
                b.text === view.blocks.find((old) => old.id === b.id)?.text && (
                  <div
                    className="workflow-table-scroll"
                    tabIndex={0}
                    role="region"
                    aria-label={say("实际结果表", "Actual results table")}
                  >
                    <table>
                      <caption>
                        {say(
                          "受管数值；点击查看原始结果及精度",
                          "Managed values; select one to inspect the result and precision",
                        )}
                      </caption>
                      <thead>
                        <tr>
                          <th>{view.sources.some(source => source.method.id === "ols-hc3") ? say("回归项／模型", "Term / model") : say("分组", "Group")}</th>
                          {[
                            ...new Set(
                              view.bindings
                                .filter((v) => b.bindingIds.includes(v.id))
                                .map((v) => v.metric),
                            ),
                          ].map((metric) => (
                            <th key={metric}>
                              {view.localDescriptive && metric === "nonmissingRows" ? say("有效观测数", "Valid observations") : resultMetricLabel(metric, en)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                          {[
                          ...new Set(
                            view.bindings
                              .filter((v) => b.bindingIds.includes(v.id))
                              .map(resultsBindingRowKey),
                          ),
                        ].map((groupKey) => (
                          <tr key={groupKey}>
                            <th scope="row">
                              {(() => {
                                const binding = view.bindings.find((v) => resultsBindingRowKey(v) === groupKey);
                                return binding?.termId ? binding.termId === "intercept" ? say("截距", "Intercept") : binding.termId.slice(6) : binding?.contrast
                                  ? `${binding.contrast.comparisonGroup} − ${binding.contrast.referenceGroup}`
                                  : binding?.groupKind === "missing" ? say("分组缺失", "Missing group") : binding?.group ?? say("总体", "Overall");
                              })()}
                            </th>
                            {[
                              ...new Set(
                                view.bindings
                                  .filter((v) => b.bindingIds.includes(v.id))
                                  .map((v) => v.metric),
                              ),
                            ].map((metric) => {
                              const binding = view.bindings.find(
                                (v) =>
                                  b.bindingIds.includes(v.id) &&
                                  v.metric === metric &&
                                  resultsBindingRowKey(v) === groupKey,
                              );
                              return (
                                <td key={metric}>
                                  {binding ? (
                                    <Button
                                      onClick={() => {
                                        setEvidence(
                                          view.sources.find(
                                            (s) =>
                                              s.sourceId === binding.sourceId,
                                          ),
                                        );
                                      }}
                                    >
                                      {binding.displayValue ??
                                        (binding.undefinedReason === "no_valid_values"
                                          ? say("无法计算（没有有效数值）", "Not estimable (no valid values)")
                                          : say("未知", "Unknown"))}
                                    </Button>
                                  ) : (
                                    say("不适用", "Not applicable")
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              <label>
                {view.localDescriptive && b.id === "descriptive-interpretation" ? blockTitle(b) : label(b.kind)}
                <textarea
                  aria-label={blockTitle(b)}
                  rows={b.kind === "table" ? 8 : 3}
                  value={b.text}
                  readOnly={readOnly || authorReviewOpen || Boolean(view.authorStatementReview) || Boolean(view.authorStatementReviewTarget) ||
                    Boolean(view.localDescriptive && (b.kind === "table" ||
                      (b.id === "descriptive-interpretation" && b.updateStatus === "review_required" && view.comparison?.tableJoin)))}
                  onChange={(e) => {
                    const text = e.target.value,
                      saved = view.blocks.find((old) => old.id === b.id);
                    setBlocks(
                      blocks.map((old) =>
                        old.id === b.id
                          ? {
                              ...old,
                              text,
                              bindingStatus:
                                text === saved?.text
                                  ? saved.bindingStatus
                                  : old.bindingIds.length
                                    ? "needs_calibration"
                                    : "unverified",
                            }
                          : old,
                      ),
                    );
                    setDirty(true);
                  }}
                />
              </label>
              {view.localDescriptive && b.kind === "table" && <p>{say("表格数值来自所选运行。请在其他文字块中写下你的解释。", "Table values come from the selected run. Write your interpretation in the other text blocks.")}</p>}
              {view.localDescriptive && b.id === "descriptive-interpretation" && view.authorStatementReview && <section
                aria-label={say("作者说明的复核依据", "Author explanation review basis")}
                data-testid="table-join-author-review-basis">
                <p>{say("作者选择", "Author choice")} {view.authorStatementReview.decision.kind === "old_only"
                  ? b.sourceIds.length > 1 ? say("保留原句的原适用范围", "Original text and its original scope") : say("保留原句，仅描述旧版", "Original text, describing the old run only")
                  : view.authorStatementReview.decision.kind === "new" ? say("引用新版", "Cites the new run")
                    : say("引用两次结果比较", "Cites the comparison of both runs")}</p>
                {view.authorStatementReview.decision.kind === "comparison" && <p>{say("所选组", "Selected group")} {view.authorStatementReview.decision.group.kind === "missing"
                  ? say("缺失分组", "Missing group") : view.authorStatementReview.decision.group.group}</p>}
                <p>{say("作者选择的依据", "Reason for the author's choice")} {view.authorStatementReview.reason}</p>
                <p>{say("科学解释为作者判断。", "Scientific interpretation is the author's judgment.")}</p>
              </section>}
              {view.localDescriptive && b.id === "descriptive-interpretation" && view.priorAuthorStatementReview && <section
                aria-label={say("先前版本的作者复核依据", "Author review basis from the previous revision")}
                data-testid="table-join-prior-author-review-basis">
                <p>{say("原理由所属的正式 Results 版本", "Adopted Results version of the original reason")} v{view.priorAuthorStatementReview.version.version} · {view.priorAuthorStatementReview.version.revisionId}</p>
                <p>{say("原理由", "Original reason")} · {view.priorAuthorStatementReview.review.reason}</p>
              </section>}
              {view.localDescriptive && b.id === "descriptive-interpretation" && b.sourceIds.length > 0 && <section
                aria-label={say("作者说明的来源", "Author explanation sources")} data-testid="table-join-author-sources">
                <p>{say("作者说明引用", "Author explanation cites")}</p>
                <ul>{b.sourceIds.map(sourceId => view.sources.find(source => source.sourceId === sourceId)).filter(source => source !== undefined)
                  .map(source => <li key={source.sourceId}>Run {source.ref.runId} · {source.ref.output.name} · {say("输出摘要", "Output digest")} {source.ref.output.digest}</li>)}</ul>
              </section>}
              {view.localDescriptive && b.id === "descriptive-interpretation" && b.updateStatus === "review_required" &&
                view.comparison?.tableJoin && view.authorStatementReviewTarget && !historicalOnly && !readOnly &&
                  <AnalysisTableJoinAuthorReview projectId={projectId} en={en} view={view} originalText={b.text}
                    target={view.authorStatementReviewTarget} disabled={busy || dirty}
                    onOpenChange={setAuthorReviewOpen} onDirtyChange={setAuthorReviewDirty} onDraft={draft => {
                      setBefore(view.markdown);
                      receive(draft);
                      setComparison(draft.comparison ? { base: draft, comparison: draft.comparison } : undefined);
                      setUpdateIds(draft.updateBlockIds ?? []);
                      setTarget(draft.comparisonTarget?.artifactId ?? "");
                      setBaseline(draft.comparisonTarget?.revisionId ?? "");
                      setNewSource(draft.comparison?.newSource.sourceId ?? "");
                      setSources(draft.sources);
                      setReason("");
                    }} />}
              {dirty &&
                b.text !== view.blocks.find((old) => old.id === b.id)?.text && (
                  <p role="status">
                    {say(
                      "文字已修改，原有数值与语境绑定待校准。保存后保留你的文字。",
                      "Text changed; existing numerical and context bindings require calibration. Saving preserves your text.",
                    )}
                  </p>
                )}
              {!!b.bindingIds.length && (
                <details>
                  <summary>
                    {say(
                      "逐项数值依据与原始精度",
                      "Numerical basis and original precision",
                    )}
                  </summary>
                  {view.bindings
                    .filter((v) => b.bindingIds.includes(v.id))
                    .map((binding) => (
                      <div key={binding.id}>
                        <p>
                          {binding.id} · {label(b.bindingStatus)}
                        </p>
                        <Button
                          onClick={() => {
                            setEvidence(
                              view.sources.find(
                                (s) => s.sourceId === binding.sourceId,
                              ),
                            );
                          }}
                        >
                          {say(
                            "返回实际结果与运行依据",
                            "Open actual result and run basis",
                          )}
                        </Button>
                        <pre className="kernel-json">
                          {JSON.stringify(binding, null, 2)}
                        </pre>
                      </div>
                    ))}
                </details>
              )}
            </fieldset>
          ))}
          {evidence && (
            <details open>
              <summary>
                {say(
                  "所选数字的实际结果依据",
                  "Actual basis for selected number",
                )}
              </summary>
              <pre className="kernel-json">
                {JSON.stringify(evidence, null, 2)}
              </pre>
            </details>
          )}
          {!historicalOnly && !view.authorStatementReviewTarget && <Button disabled={busy || readOnly || authorReviewOpen || Boolean(view.authorStatementReview)} onClick={() => void save()}>
            {say(
              "保存 Results 草稿并查看完整差异",
              "Save Results draft and inspect full diff",
            )}
          </Button>}
          {dirty && (
            <p role="status">
              {say(
                "尚有未保存编辑，保存完整预览后才能送入 Review。",
                "Unsaved edits remain. Save the complete preview before Review.",
              )}
            </p>
          )}
          {!dirty && (
            <>
              <details open>
                <summary>
                  {say(
                    "完整 Markdown 成果预览",
                    "Complete Markdown product preview",
                  )}
                </summary>
                <pre className="kernel-json">{view.markdown}</pre>
              </details>
              {before && (
                <details open>
                  <summary>
                    {say(
                      "Results 完整版本差异",
                      "Complete Results revision diff",
                    )}
                  </summary>
                  <ResultsDiff before={before} after={view.markdown} />
                </details>
              )}
              {!historicalOnly && <>{view.localDescriptive ? <p>
                {tableJoinTarget ? say("修订已采纳 Results 文稿", "Revise adopted Results manuscript") + ` · ${tableJoinTarget.artifactId} · ${tableJoinTarget.revisionId}` : say("Results 保存目标：新建 Markdown 受管材料", "Results adoption target: new managed Markdown material")}
              </p> : <label>
                {say("Results 保存目标", "Results adoption target")}
                <select
                  value={target}
                  onChange={(e) => {
                    setTarget(e.target.value);
                  }}
                >
                  <option value="">
                    {say(
                      "新建 Markdown 受管材料",
                      "New managed Markdown material",
                    )}
                  </option>
                  {choices.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title} · {say("追加修订", "Append revision")}
                    </option>
                  ))}
                </select>
              </label>}
              <label>
                {say("Results 采纳理由", "Results adoption reason")}
                <textarea
                  aria-label={say(
                    "Results 采纳理由",
                    "Results adoption reason",
                  )}
                  rows={2}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                  }}
                />
              </label>
              <Button
                disabled={busy || readOnly || authorReviewOpen || !reason.trim() || !view.draftId}
                onClick={() =>
                  void act(async () => {
                    const a = materials.artifacts.find((a) => a.id === target),
                      input = {
                        runId: view.runId,
                        candidateId: view.candidateId,
                        expectedDraftId: view.draftId,
                        target: tableJoinTarget ?? (!view.localDescriptive && a
                          ? { artifactId: a.id, revisionId: a.activeRevisionId }
                          : null),
                        reason,
                        ...(comparison
                          ? {
                              comparisonId: comparison.comparison.comparisonId,
                              updateBlockIds: updateIds,
                            }
                          : {}),
                      },
                      key = JSON.stringify(input);
                    if (prepareKey.current?.key !== key)
                      prepareKey.current = {
                        key,
                        requestId: crypto.randomUUID(),
                      };
                    const review = await researchRoomApi.kernel(
                      projectId,
                      "workflow_results_prepare",
                      {
                        input: {
                          ...input,
                          requestId: prepareKey.current.requestId,
                        },
                      },
                      decodeReview,
                    );
                    onReview(review);
                  })
                }
              >
                {say("将 Results 送入正式审议", "Send Results to Review")}
              </Button>
              </>}
            </>
          )}
          {!historicalOnly && view.adopted.map((ref) => (
            <div key={ref.revisionId} className="kernel-actions">
              <p>
                {say("已采纳稿件修订", "Adopted manuscript revision")}:{" "}
                {ref.revisionId} ·{" "}
                {ref.current
                  ? say("当前", "Current")
                  : say("历史对照", "Historical comparison")}
              </p>
              <Button onClick={() => void act(() => exportCopy(ref))}>
                {say("导出 Results Markdown", "Export Results Markdown")}
              </Button>
              {view.localDescriptive && <Button data-testid="results-open-adopted" data-results-revision={ref.revisionId} disabled={busy || dirty || authorReviewOpen} onClick={() => void act(async () => {
                const adopted = await researchRoomApi.kernel(projectId, "workflow_results_read", {
                  input: { runId: view.runId, candidateId: view.candidateId, target: { artifactId: ref.artifactId, revisionId: ref.revisionId } },
                }, decodeResults);
                if (adopted.runId !== view.runId || adopted.candidateId !== view.candidateId ||
                    !adopted.adopted.some(item => item.artifactId === ref.artifactId && item.revisionId === ref.revisionId)) throw Error("result_unproven");
                setInspectedVersion(adopted);
              })}>{say("打开此采纳版本", "Open this adopted revision")}</Button>}
            </div>
          ))}
          {!historicalOnly && !view.localDescriptive && <details className="results-comparison">
            <summary>
              {say(
                "新分析结果 → 稿件影响与选择更新",
                "New analysis result → manuscript impact and selective update",
              )}
            </summary>
            <p>
              {say(
                "数据或方法变化但没有新结果时，应先在原分析入口准备并批准重新分析；此处不会计算或自动重跑。另一份成功结果由你明确选择，时间最新不自动成为正式替代。",
                "When data or methods change without a new result, prepare and approve analysis through the existing analysis entry. This screen does not compute or rerun it. Select the other successful result explicitly; the latest run is not automatically a replacement.",
              )}
            </p>
            <Button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const s = await researchRoomApi.kernel(
                    projectId,
                    "workflow_results_sources",
                    { input: {} },
                    decodeResultsSources,
                  );
                  setSources(s.sources);
                })
              }
            >
              {say("载入可比较实际结果", "Load actual results for comparison")}
            </Button>
            <label>
              {say("已采纳稿件基线", "Adopted manuscript baseline")}
              <select
                value={baseline}
                onChange={(e) => {
                  setBaseline(e.target.value);
                  setComparison(undefined);
                }}
              >
                <option value="">
                  {say(
                    "选择确切已采纳版本",
                    "Select an exact adopted revision",
                  )}
                </option>
                {view.adopted.map((ref) => (
                  <option key={ref.revisionId} value={ref.revisionId}>
                    {ref.revisionId} ·{" "}
                    {ref.current
                      ? say("当前", "Current")
                      : say("历史", "Historical")}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {say("另一份实际分析结果", "Another actual analysis result")}
              <select
                aria-label={say(
                  "另一份实际分析结果",
                  "Another actual analysis result",
                )}
                value={newSource}
                onChange={(e) => {
                  setNewSource(e.target.value);
                  setComparison(undefined);
                }}
              >
                <option value="">
                  {say("明确选择新结果", "Explicitly select a new result")}
                </option>
                {sources.map((s) => (
                  <option key={s.sourceId} value={s.sourceId}>
                    {s.ref.sourceKind} · {s.ref.runId} · {s.ref.output.name}
                  </option>
                ))}
              </select>
            </label>
            {view.olsComparison && <label>{say("明确替换哪一列", "Explicitly choose a column to replace")}<select aria-label={say("明确替换哪一列", "Explicitly choose a column to replace")} value={updateColumn} onChange={event => {setUpdateColumn(event.target.value as "" | "left" | "right");setComparison(undefined);}}><option value="">{say("选择待替换列", "Choose a column")}</option><option value="left">{say("左列", "Left")} · {view.olsComparison.columns[0].label}</option><option value="right">{say("右列", "Right")} · {view.olsComparison.columns[1].label}</option></select></label>}
            <Button
              disabled={busy || readOnly || dirty || !baseline || !newSource || Boolean(view.olsComparison && !updateColumn)}
              onClick={() =>
                void act(async () => {
                  const ref = view.adopted.find(
                      (r) => r.revisionId === baseline,
                    ),
                    s = sources.find((s) => s.sourceId === newSource);
                  if (!ref || !s) return;
                  const v = await researchRoomApi.kernel(
                    projectId,
                    "workflow_results_compare",
                    {
                      input: {
                        artifactId: ref.artifactId,
                        revisionId: ref.revisionId,
                        newSourceRef: s.ref,
                        ...(view.olsComparison && updateColumn ? { column: updateColumn } : {}),
                      },
                    },
                    decodeResultsComparison,
                  );
                  setComparison(v);
                  setModelChangeConfirmed(false);
                  setBefore(v.base.markdown);
                  receive(v.base);
                  setTarget(ref.artifactId);
                  setUpdateIds(
                    v.comparison.impacts
                      .filter((i) => i.defaultSelected)
                      .map((i) => i.blockId),
                  );
                  setDirty(true);
                })
              }
            >
              {say(
                "比较结果与稿件影响",
                "Compare results and manuscript impact",
              )}
            </Button>
            {comparison && (
              <>
                {comparison.comparison.olsColumnChange && <section aria-label={say("单列替换及样本声明变化", "Single-column replacement and sample statement changes")}><h5>{say("替换前样本关系", "Sample relationship before replacement")}</h5><OlsSampleRelation relation={comparison.comparison.olsColumnChange.before.sampleRelation} en={en} /><h5>{say("所选列替换后的完整表预览", "Complete table after the selected column replacement")}</h5><OlsComparisonTable comparison={comparison.comparison.olsColumnChange.after} en={en} /><p>{say("未选列保留确切原模型及输出；整张表的行映射和样本声明已重新核验。", "The unselected column retains its exact model and output. Row mapping and sample statements are reverified for the complete table.")}</p></section>}
                {comparison.comparison.modelChange && <label><input type="checkbox" checked={modelChangeConfirmed} onChange={event => { setModelChangeConfirmed(event.target.checked); }} />{say("我已核对完整模型条件变化，明确选择用新模型的完整结果表替换所选表；同名变量不代表相同模型，其他解释保留并待校准。", "I reviewed the complete model-condition change and explicitly choose the new model's complete table for the selected replacement. Matching variable names do not imply the same model; other explanations are retained for calibration.")}</label>}
                <h5>
                  {say(
                    "真实条件与数值差异",
                    "Actual condition and numerical differences",
                  )}
                </h5>
                <pre className="kernel-json">
                  {JSON.stringify(
                    {
                      conditionDiffs: comparison.comparison.conditionDiffs,
                      metricDiffs: comparison.comparison.metricDiffs,
                    },
                    null,
                    2,
                  )}
                </pre>
                <p>
                  {say(
                    "表格按完整结果块更新，防止跨运行口径混搭。解释始终由作者复核；未选择部分保留原文与待复核状态。",
                    "Update the entire table block to preserve a coherent result. Interpretations require author review; unselected sections keep their wording and review status.",
                  )}
                </p>
                <fieldset disabled={busy || readOnly}>
                  <legend>
                    {say(
                      "选择 Results 更新范围",
                      "Select Results update scope",
                    )}
                  </legend>
                  {comparison.comparison.impacts.map((i) => (
                    <label key={i.blockId} data-result-block={i.blockId}>
                      <input
                        type="checkbox"
                        checked={updateIds.includes(i.blockId)}
                        onChange={(e) => {
                          setUpdateIds(
                            e.target.checked
                              ? [...updateIds, i.blockId]
                              : updateIds.filter((id) => id !== i.blockId),
                          );
                          setDirty(true);
                        }}
                      />
                      {(() => { const block = comparison.base.blocks.find(b => b.id === i.blockId); return block ? blockTitle(block) : i.blockId; })()}{" "}
                      · {label(i.status)}
                      <span> · {i.reason}</span>
                    </label>
                  ))}
                </fieldset>
                <Button
                  disabled={busy || readOnly || !updateIds.length || Boolean(comparison.comparison.modelChange && !modelChangeConfirmed)}
                  onClick={() => void save()}
                >
                  {say(
                    "生成所选更新的完整预览",
                    "Prepare full preview of selected updates",
                  )}
                </Button>
              </>
            )}
          </details>}
          {!historicalOnly && <Button disabled={busy || dirty || authorReviewOpen} onClick={() => void load()}>
            {say("重新读取 Results 保存状态", "Reload saved Results state")}
          </Button>}
        </>
      )}
    </section>
  );
}
