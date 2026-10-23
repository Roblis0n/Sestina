import { useEffect, useRef, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import {
  decodeAgentRun,
  type AgentRunDto,
  type AgentScopeDto,
} from "../../api/agent-dto.js";
import { decodeLocalJson } from "../../api/kernel-dto.js";
import type { KernelReviewDto } from "../../api/kernel-dto.js";
import {
  decodeResultsSources,
  resultsMetricsForMethod,
  type ResultsInputDto,
  type ResultsSourceDto,
} from "../../api/results-dto.js";
import { Button } from "../primitives/Button.js";
import { ResultsFigurePanel } from "./ResultsFigurePanel.js";

export const resultMetricLabel = (id: string, en: boolean) =>
  ({
    inputRows: ["输入记录数", "Input records"],
    uniqueRows: ["处理后记录数", "Retained records"],
    duplicateRows: ["重复记录数", "Duplicate records"],
    missingValueRows: ["缺失值数", "Missing values"],
    nonmissingRows: ["有效值数", "Nonmissing values"],
    sum: ["总和", "Sum"],
    mean: ["均值", "Mean"],
    minimum: ["最小值", "Minimum"],
    maximum: ["最大值", "Maximum"],
    median: ["中位数", "Median"],
    sampleStandardDeviation: ["样本标准差（n−1）", "Sample standard deviation (n−1)"],
  })[id]?.[en ? 1 : 0] ?? id;

export function ResultsWorkflowPanel({
  projectId,
  en,
  readOnly,
  executionHost,
  managedPi,
  runs,
  onCreated,
  onReview,
}: {
  projectId: string;
  en: boolean;
  readOnly: boolean;
  executionHost: string;
  managedPi: AgentScopeDto["managedPi"] | undefined;
  runs: AgentRunDto[];
  onCreated: (r: AgentRunDto) => void;
  onReview: (review: KernelReviewDto) => void;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  const [sources, setSources] = useState<ResultsSourceDto[]>([]),
    [selected, setSelected] = useState(""),
    [metrics, setMetrics] = useState<string[]>([]),
    [groups, setGroups] = useState<string[]>([]),
    [includeMissingGroup, setIncludeMissingGroup] = useState(false),
    [goal, setGoal] = useState(""),
    [outbound, setOutbound] = useState(false),
    [preview, setPreview] = useState<ResultsInputDto>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const root = useRef<HTMLDetailsElement>(null),
    pending = useRef<{
      key: string;
      requestId: string;
      validUntil: string;
    } | null>(null),
    dirty = useRef(false);
  dirty.current = Boolean(selected || goal);
  const reset = () => {
    setPreview(undefined);
  };
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(
        `${say("操作未完成，选择与输入已保留。", "The operation did not complete; your input is retained.")} (${e && typeof e === "object" && "code" in e ? String(e.code) : e instanceof Error ? e.message : "operation_failed"})`,
      );
    } finally {
      setBusy(false);
    }
  };
  const load = async () => {
    const v = await researchRoomApi.kernel(
      projectId,
      "workflow_results_sources",
      { input: {} },
      decodeResultsSources,
    );
    setSources(v.sources);
    return v.sources;
  };
  useEffect(() => {
    void act(async () => {
      await load();
    });
  }, [projectId, runs.length]);
  useEffect(() => {
    const choose = (event: Event) => {
      const ref = (
        event as CustomEvent<{
          runId: string;
          candidateId?: string;
          planId?: string;
        }>
      ).detail;
      void act(async () => {
        const choices = await load(),
          chosen = choices.find(
            (s) =>
              s.ref.runId === ref.runId &&
              (!ref.planId || s.ref.planId === ref.planId) &&
              (!ref.candidateId ||
                s.ref.output.candidateId === ref.candidateId),
          );
        if (chosen) {
          setSelected(chosen.sourceId);
          setGroups(chosen.statistics.groups.map((g) => g.group).filter((group): group is string => group !== null));
          setMetrics([...resultsMetricsForMethod(chosen.method)]);
          setIncludeMissingGroup(false);
          reset();
        } else
          setError(
            say(
              "该运行暂无可核验的描述统计产物。",
              "This run has no verifiable descriptive statistics output.",
            ),
          );
        if (root.current) {
          root.current.open = true;
          root.current.scrollIntoView({ block: "start" });
        }
      });
    };
    const leave = (e: Event) => {
      if (dirty.current) {
        e.preventDefault();
        const d = (e as CustomEvent<{ discard?: () => void } | undefined>)
          .detail;
        if (d)
          d.discard = () => {
            dirty.current = false;
          };
      }
    };
    window.addEventListener("sestina-results-select", choose);
    window.addEventListener("sestina-before-navigate", leave);
    return () => {
      window.removeEventListener("sestina-results-select", choose);
      window.removeEventListener("sestina-before-navigate", leave);
    };
  }, [projectId]);
  const chosen = sources.find((s) => s.sourceId === selected);
  const availableMetrics = chosen ? resultsMetricsForMethod(chosen.method) : [];
  const availableGroups = chosen?.statistics.groups.flatMap((group) => group.group === null ? [] : [group.group]) ?? [];
  const hasMissingGroupBucket =
    chosen?.method.version === "2.0.0" &&
    chosen.method.variables.group !== null &&
    chosen.statistics.groups.some((group) => group.group === null);
  return (
    <details ref={root} className="kernel-workflow-panel results-workflow">
      <summary>
        {say(
          "分析结果 → 结果表与 Results 稿件",
          "Analysis results → tables and Results manuscript",
        )}
      </summary>
      <p>
        {say(
          "选择真实已执行的描述统计产物。表格与受管数字来自实际输出；观察、解释候选和局限分开，数值一致不证明科学解释成立。",
          "Select an actual executed descriptive statistics output. Tables and managed numbers come from that output. Observations, proposed interpretations and limitations remain separate; numerical agreement does not establish scientific validity.",
        )}
      </p>
      <fieldset disabled={busy || readOnly}>
        <legend>{say("结果写作范围", "Results writing scope")}</legend>
        <Button
          onClick={() =>
            void act(async () => {
              await load();
              reset();
            })
          }
        >
          {say("刷新实际结果", "Refresh actual results")}
        </Button>
        <label>
          {say("选择分析作业和输出", "Select analysis job and output")}
          <select
            aria-label={say(
              "选择分析作业和输出",
              "Select analysis job and output",
            )}
            value={selected}
            onChange={(e) => {
              const s = sources.find((v) => v.sourceId === e.target.value);
              setSelected(e.target.value);
              setGroups(s?.statistics.groups.map((g) => g.group).filter((group): group is string => group !== null) ?? []);
              setMetrics(s ? [...resultsMetricsForMethod(s.method)] : []);
              setIncludeMissingGroup(false);
              reset();
            }}
          >
            <option value="">
              {say("请选择实际结果", "Choose an actual result")}
            </option>
            {sources.map((s) => (
              <option value={s.sourceId} key={s.sourceId}>
                {s.ref.sourceKind} · {s.ref.runId} · {s.ref.output.name} ·{" "}
                {s.status === "partial"
                  ? say("部分完成", "Partial")
                  : say("已完成", "Completed")}
              </option>
            ))}
          </select>
        </label>
        {!sources.length && (
          <p role="status">
            {say(
              "暂无已核验的受支持结果。若数据或方法已改变，请使用已有分析入口准备并批准新分析；这里不会自动执行。",
              "No verified supported result is available. If data or methods changed, prepare and approve an analysis through the existing analysis entry; this screen does not start one automatically.",
            )}
          </p>
        )}
        {chosen && (
          <>
            <p>
              {say(
                "实际处理／输入／未处理记录",
                "Processed / input / unprocessed records",
              )}
              : {chosen.coverage.processedRows} / {chosen.coverage.inputRows} /{" "}
              {chosen.coverage.unprocessedRows}
            </p>
            {chosen.notes.map((n, i) => (
              <p key={i}>{n}</p>
            ))}
            <fieldset>
              <legend>{say("选择指标", "Select metrics")}</legend>
              {availableMetrics.map((m) => (
                <label key={m}>
                  <input
                    type="checkbox"
                    checked={metrics.includes(m)}
                    onChange={(e) => {
                      setMetrics(
                        e.target.checked
                          ? [...metrics, m]
                          : metrics.filter((v) => v !== m),
                      );
                      reset();
                    }}
                  />
                  {resultMetricLabel(m, en)}
                </label>
              ))}
            </fieldset>
            <fieldset>
              <legend>{say("选择分组", "Select groups")}</legend>
              {hasMissingGroupBucket && (
                <label data-testid="results-missing-group">
                  <input
                    type="checkbox"
                    checked={includeMissingGroup}
                    onChange={(event) => {
                      setIncludeMissingGroup(event.target.checked);
                      reset();
                    }}
                  />
                  {say("分组缺失", "Missing group")}
                </label>
              )}
              {availableGroups.map((group) => (
                <label key={group}>
                  <input
                    type="checkbox"
                    checked={groups.includes(group)}
                    onChange={(e) => {
                      setGroups(
                        e.target.checked
                          ? [...groups, group]
                          : groups.filter((v) => v !== group),
                      );
                      reset();
                    }}
                  />
                  {group}
                </label>
              ))}
            </fieldset>
            <details>
              <summary>
                {say(
                  "查看结果、输入和方法身份",
                  "Inspect result, input and method identity",
                )}
              </summary>
              <pre className="kernel-json">
                {JSON.stringify(chosen, null, 2)}
              </pre>
            </details>
          </>
        )}
        <label>
          {say("Results 写作目标", "Results writing goal")}
          <textarea
            aria-label={say("Results 写作目标", "Results writing goal")}
            rows={3}
            value={goal}
            onChange={(e) => {
              setGoal(e.target.value);
              reset();
            }}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={outbound}
            onChange={(e) => {
              setOutbound(e.target.checked);
              reset();
            }}
          />
          {say(
            "允许将所选统计结果、方法条件和字典用于本次写作外发",
            "Allow the selected statistics, method conditions and dictionary in this writing task's outbound context",
          )}
        </label>
        <p>
          {say(
            "原始数据、完整代码和 reproduction 包不随结果写作自动外发。下一步仍需查看任务外发范围并经原生确认。",
            "Raw data, full code and reproduction packages are not automatically sent for writing. Inspect the task's outbound scope and confirm it in the native dialog next.",
          )}
        </p>
        <Button
          disabled={!chosen || !metrics.length || !goal.trim() || !outbound}
          onClick={() =>
            void act(async () => {
              if (!chosen) return;
              const p = await researchRoomApi.kernel(
                projectId,
                "workflow_results_input",
                {
                  input: {
                    selectedSources: [chosen.ref],
                    metrics,
                    groups,
                    ...(hasMissingGroupBucket && includeMissingGroup ? { includeMissingGroup: true } : {}),
                    writingGoal: goal,
                    confirmed: true,
                  },
                },
                decodeLocalJson,
              );
              setPreview(p as unknown as ResultsInputDto);
            })
          }
        >
          {say("核对结果写作外发内容", "Inspect Results writing context")}
        </Button>
        {preview && (
          <section
            aria-label={say("结果写作外发预览", "Results outbound preview")}
          >
            <pre className="kernel-json">
              {JSON.stringify(
                preview.outboundContext ?? preview.workflow.config,
                null,
                2,
              )}
            </pre>
            <Button
              disabled={executionHost !== "pi-cli" || !managedPi}
              onClick={() =>
                void act(async () => {
                  const input = {
                      workflow: preview.workflow,
                      materials: preview.materials ?? [],
                      goal,
                      budget: {
                        requests: 16,
                        tools: 80,
                        outputTokens: 2048,
                        candidateBytes: 2097152,
                        concurrency: 1,
                      },
                      hostProduct: executionHost,
                      managedPi,
                    },
                    key = JSON.stringify(input);
                  if (pending.current?.key !== key)
                    pending.current = {
                      key,
                      requestId: crypto.randomUUID(),
                      validUntil: new Date(Date.now() + 7200000).toISOString(),
                    };
                  const r = await researchRoomApi.kernel(
                    projectId,
                    "agent_create",
                    {
                      input: {
                        ...input,
                        requestId: pending.current.requestId,
                        validUntil: pending.current.validUntil,
                      },
                    },
                    decodeAgentRun,
                  );
                  pending.current = null;
                  dirty.current = false;
                  setSelected("");
                  setGoal("");
                  setPreview(undefined);
                  onCreated(r);
                })
              }
            >
              {say("创建 Results 写作任务", "Create Results writing task")}
            </Button>
          </section>
        )}
        {(executionHost !== "pi-cli" || !managedPi) && (
          <p>
            {say(
              "请在上方选择 Windows 独立 Pi 和受管多步，使用单 Agent 生成候选。",
              "Select Windows standalone Pi and managed multi-step above to generate a single-Agent candidate.",
            )}
          </p>
        )}
      </fieldset>
      <ResultsFigurePanel projectId={projectId} en={en} readOnly={readOnly} sources={sources} onReview={onReview} />
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}
