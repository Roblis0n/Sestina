import { useEffect, useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import {
  decodeBriefView,
  decodeLocalJson,
  type ObjectReferenceDto,
} from "../../api/kernel-dto.js";
import { Button } from "../primitives/Button.js";
import { BriefRelationshipPicker } from "./BriefRelationshipPicker.js";
import type { MemoryItemDto } from "./KernelMemoryPanel.js";
import { readableKernelValue } from "./kernel-copy.js";

export interface AgentContextDraft {
  schemaVersion: "1.0.0";
  memories: {
    id: string;
    version: number;
    contentHash: string;
    outbound: boolean;
  }[];
  constraints: {
    kind: "brief" | "decision" | "issue";
    id: string;
    version: number;
    contentHash: string;
    outbound: boolean;
  }[];
  retention: "candidates_only" | "memory_proposals";
  compression: "deterministic" | "model_summary";
  maxBytes: number;
}
interface MemoryChoice {
  item: MemoryItemDto;
  recallEligible: boolean;
  sendEligible: boolean;
  reason: string;
}
export function contextReason(reason: string, en: boolean) {
  const copy: Record<string, [string, string]> = {
    forgotten: ["已忘记", "Forgotten"],
    active: ["来源有效", "Current source"],
    candidate: ["尚待用户确认", "Awaiting user confirmation"],
    retired: ["已停止使用", "Retired"],
    expired: ["已过期", "Expired"],
    source_unavailable: ["来源不可用", "Source unavailable"],
    source_version_changed: [
      "来源版本已变化，需重新核对",
      "Source revision changed; recheck required",
    ],
    source_content_changed: [
      "来源内容已变化，需重新核对",
      "Source content changed; recheck required",
    ],
    goal_changed: [
      "任务目标已变化，需重新核对",
      "Task goal changed; recheck required",
    ],
    outbound_denied: ["没有外发权限", "Sending is not approved"],
    memory_producer_unproven: [
      "无法核实记忆的产生者及来源，不能将其作为研究上下文",
      "The memory producer and provenance cannot be verified; it cannot be used as research context",
    ],
    memory_retention_not_authorized: [
      "本任务未获准提出长期记忆候选，请先调整并重新批准任务权限",
      "This task is not authorized to propose long-term memories; update and approve its permissions first",
    ],
    not_selected: ["本次未选择", "Not selected for this task"],
    memory_changed: [
      "记忆内容或版本已变化，请重新选择",
      "Memory content or revision changed; select it again",
    ],
    outbound_not_authorized: [
      "没有获准发送这项上下文",
      "Sending this context is not approved",
    ],
    independent_first_round: [
      "独立首轮保持隔离",
      "Withheld for the independent first round",
    ],
    origin_direction_changed: [
      "产生该记忆的任务方向已变化",
      "The task direction that produced this memory changed",
    ],
    source_not_authorized: [
      "记忆所依赖的来源未获本次任务授权",
      "This task has not approved the sources on which the memory depends",
    ],
    source_changed: [
      "记忆所依赖的来源已变化",
      "The sources on which the memory depends changed",
    ],
    constraint_changed: [
      "正式约束内容或版本已变化",
      "Formal constraint content or revision changed",
    ],
    independent_round: [
      "独立首轮保持隔离",
      "Withheld for the independent first round",
    ],
  };
  return copy[reason]?.[en ? 1 : 0] ?? reason;
}

export function AgentContextChoices({
  rows,
  value,
  onChange,
  en,
  disabled,
}: {
  rows: MemoryChoice[];
  value: AgentContextDraft;
  onChange: (value: AgentContextDraft) => void;
  en: boolean;
  disabled: boolean;
}) {
  const say = (zh: string, english: string) => (en ? english : zh);
  return (
    <fieldset disabled={disabled}>
      <legend>
        {say("逐项选择研究记忆", "Choose research memories individually")}
      </legend>
      <p>
        {say(
          "研究记忆仅提供有来源的工作提示，不替代正式决定。读取、外发和长期保留分别授权；未选记忆不妨碍继续任务。",
          "Research memories provide sourced working hints and do not replace formal decisions. Reading, sending and retention require separate choices. You can continue without selecting a memory.",
        )}
      </p>
      {!rows.length && (
        <p>
          {say(
            "当前没有研究记忆。可以不选择记忆继续。",
            "No research memories are available. You can continue without them.",
          )}
        </p>
      )}
      {rows.map((row) => {
        const selected = value.memories.find((item) => item.id === row.item.id);
        const changed =
          selected &&
          (selected.version !== row.item.version ||
            selected.contentHash !== row.item.contentHash);
        return (
          <article key={row.item.id}>
            {row.item.state === "forgotten" ? (
              <p>{say("已忘记", "Forgotten")}</p>
            ) : (
              <pre className="kernel-json">
                {readableKernelValue(row.item.content ?? null, en)}
              </pre>
            )}
            <p>
              {say("版本", "Version")} {row.item.version} ·{" "}
              {contextReason(row.reason, en)}
            </p>
            {changed && (
              <p role="status">
                {say(
                  "先前选择的版本已变化。请取消选择，核对后重新选择。",
                  "The selected revision changed. Remove it, then reselect after checking.",
                )}
              </p>
            )}
            <label>
              <input
                type="checkbox"
                disabled={
                  !selected && (!row.recallEligible || !row.item.contentHash)
                }
                checked={!!selected}
                onChange={(event) => {
                  onChange({
                    ...value,
                    memories:
                      event.target.checked && row.item.contentHash
                        ? [
                            ...value.memories.filter(
                              (item) => item.id !== row.item.id,
                            ),
                            {
                              id: row.item.id,
                              version: row.item.version,
                              contentHash: row.item.contentHash,
                              outbound: false,
                            },
                          ]
                        : value.memories.filter(
                            (item) => item.id !== row.item.id,
                          ),
                  });
                }}
              />
              {say("允许本任务读取", "Read in this task")}
            </label>
            <label>
              <input
                type="checkbox"
                disabled={
                  !selected ||
                  (!selected.outbound && (!row.sendEligible || !!changed))
                }
                checked={selected?.outbound ?? false}
                onChange={(event) => {
                  onChange({
                    ...value,
                    memories: value.memories.map((item) =>
                      item.id === row.item.id
                        ? { ...item, outbound: event.target.checked }
                        : item,
                    ),
                  });
                }}
              />
              {say("允许发送给选定模型", "Allow sending to the selected model")}
            </label>
          </article>
        );
      })}
      <div className="kernel-form-grid">
        <label>
          {say("长期保留", "Long-term retention")}
          <select
            value={value.retention}
            onChange={(event) => {
              onChange({
                ...value,
                retention: event.target.value as AgentContextDraft["retention"],
              });
            }}
          >
            <option value="candidates_only">
              {say("只保留本任务候选", "Keep only this task's candidates")}
            </option>
            <option value="memory_proposals">
              {say(
                "允许提出记忆候选，仍需我确认",
                "Allow memory proposals for my confirmation",
              )}
            </option>
          </select>
        </label>
        <label>
          {say("上下文压缩方式", "Context compression")}
          <select
            value={value.compression}
            onChange={(event) => {
              onChange({
                ...value,
                compression: event.target
                  .value as AgentContextDraft["compression"],
              });
            }}
          >
            <option value="deterministic">
              {say(
                "确定性裁剪，不新增模型请求",
                "Deterministic trimming without extra model requests",
              )}
            </option>
            <option value="model_summary">
              {say(
                "模型摘要，计入本任务总预算",
                "Model summary charged to this task's total budget",
              )}
            </option>
          </select>
        </label>
        <label>
          {say("上下文上限（字节）", "Context limit (bytes)")}
          <input
            type="number"
            min={16384}
            max={262144}
            step={1024}
            value={value.maxBytes}
            onChange={(event) => {
              onChange({ ...value, maxBytes: Number(event.target.value) });
            }}
          />
        </label>
      </div>
    </fieldset>
  );
}

export function AgentContextSelection({
  projectId,
  value,
  onChange,
  en,
  disabled,
}: {
  projectId: string;
  value: AgentContextDraft | undefined;
  onChange: (value: AgentContextDraft | undefined) => void;
  en: boolean;
  disabled: boolean;
}) {
  const [rows, setRows] = useState<MemoryChoice[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);
  const enabled = value !== undefined;
  const say = (zh: string, english: string) => (en ? english : zh);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setLoading(true);
    setError("");
    void researchRoomApi
      .kernel(projectId, "memory", {}, decodeLocalJson)
      .then((raw) => {
        const projection = raw as unknown as { items: MemoryChoice[] };
        if (!Array.isArray(projection.items)) throw Error("invalid_payload");
        if (alive) setRows(projection.items);
      })
      .catch(() => {
        if (alive) {
          setRows([]);
          setError(
            say(
              "研究记忆读取失败。可重试，或取消额外上下文后继续任务。",
              "Research memories could not be loaded. Retry, or disable extra context to continue.",
            ),
          );
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [projectId, enabled, reload]);
  useEffect(() => {
    const invalidate = () => {
      setRows([]);
      setReload((n) => n + 1);
    };
    const channel = new BroadcastChannel("sestina-kernel-context");
    channel.onmessage = invalidate;
    window.addEventListener("sestina-kernel-context", invalidate);
    return () => {
      channel.close();
      window.removeEventListener("sestina-kernel-context", invalidate);
    };
  }, [projectId]);
  async function addConstraint(ref: {
    kind: "brief" | "decision" | "issue";
    id: string;
    version: number;
  }) {
    if (!value) return;
    setLoading(true);
    setError("");
    try {
      const source = (await researchRoomApi.kernel(
        projectId,
        "memory_source",
        { objectRef: ref },
        decodeLocalJson,
      )) as { contentFingerprint: string };
      if (typeof source.contentFingerprint !== "string")
        throw Error("invalid_payload");
      onChange({
        ...value,
        constraints: [
          ...value.constraints.filter(
            (item) => !(item.kind === ref.kind && item.id === ref.id),
          ),
          { ...ref, contentHash: source.contentFingerprint, outbound: false },
        ],
      });
    } catch {
      setError(
        say(
          "约束版本已变化或无法读取，请重新选择。",
          "The constraint changed or could not be read. Select it again.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }
  return (
    <details className="agent-context-selection">
      <summary>
        {say("研究上下文与记忆权限", "Research context and memory permissions")}
      </summary>
      <label>
        <input
          type="checkbox"
          disabled={disabled || loading}
          checked={enabled}
          onChange={(event) => {
            onChange(
              event.target.checked
                ? {
                    schemaVersion: "1.0.0",
                    memories: [],
                    constraints: [],
                    retention: "candidates_only",
                    compression: "deterministic",
                    maxBytes: 65536,
                  }
                : undefined,
            );
          }}
        />
        {say(
          "为本任务单独选择额外上下文",
          "Choose extra context for this task",
        )}
      </label>
      <p>
        {say(
          "旧任务不会自动获得新的记忆权限。保存后仍需在可信预览中批准选定范围。",
          "Existing tasks receive no new memory permissions automatically. The selected scope still needs approval in the trusted preview after saving.",
        )}
      </p>
      {value && (
        <>
          {error && <p role="alert">{error}</p>}
          {loading && (
            <p role="status">{say("正在核对上下文…", "Checking context…")}</p>
          )}
          <AgentContextChoices
            rows={rows}
            value={value}
            onChange={onChange}
            en={en}
            disabled={disabled || loading}
          />
          <Button
            disabled={disabled || loading}
            onClick={() => {
              setReload((n) => n + 1);
            }}
          >
            {say("重新读取记忆", "Reload memories")}
          </Button>
          <fieldset disabled={disabled || loading}>
            <legend>
              {say(
                "正式约束与未解决问题",
                "Formal constraints and unresolved issues",
              )}
            </legend>
            <Button
              onClick={() => {
                void (async () => {
                  try {
                    const brief = await researchRoomApi.kernel(
                      projectId,
                      "brief",
                      {},
                      decodeBriefView,
                    );
                    if (!brief.brief) throw Error("missing");
                    await addConstraint({
                      kind: "brief",
                      id: brief.brief.id,
                      version: brief.brief.version,
                    });
                  } catch {
                    setError(
                      say(
                        "当前简报不可用。",
                        "The current Brief is unavailable.",
                      ),
                    );
                  }
                })();
              }}
            >
              {say("选择当前简报", "Select current Brief")}
            </Button>
            {(["decision", "issue"] as const).map((kind) => (
              <details key={kind}>
                <summary>
                  {kind === "decision"
                    ? say("选择正式决定", "Select formal decisions")
                    : say("选择待核问题", "Select unresolved issues")}
                </summary>
                <BriefRelationshipPicker
                  projectId={projectId}
                  language={en ? "en" : "zh-CN"}
                  kind={kind}
                  selected={
                    value.constraints.filter(
                      (item) => item.kind === kind,
                    ) as ObjectReferenceDto[]
                  }
                  onSelect={(ref) => {
                    void addConstraint({
                      kind,
                      id: ref.id,
                      version: ref.version,
                    });
                  }}
                  onRemove={(ref) => {
                    onChange({
                      ...value,
                      constraints: value.constraints.filter(
                        (item) => item.id !== ref.id || item.kind !== kind,
                      ),
                    });
                  }}
                />
              </details>
            ))}
            <ul>
              {value.constraints.map((item) => (
                <li key={`${item.kind}:${item.id}`}>
                  {item.kind === "brief"
                    ? say("简报", "Brief")
                    : item.kind === "decision"
                      ? say("决定", "Decision")
                      : say("问题", "Issue")}{" "}
                  · {item.id} · {say("版本", "Version")} {item.version}
                  <label>
                    <input
                      type="checkbox"
                      checked={item.outbound}
                      onChange={(event) => {
                        onChange({
                          ...value,
                          constraints: value.constraints.map((other) =>
                            other.kind === item.kind && other.id === item.id
                              ? { ...other, outbound: event.target.checked }
                              : other,
                          ),
                        });
                      }}
                    />
                    {say("允许外发此约束", "Allow sending this constraint")}
                  </label>
                  <Button
                    onClick={() => {
                      onChange({
                        ...value,
                        constraints: value.constraints.filter(
                          (other) =>
                            other.kind !== item.kind || other.id !== item.id,
                        ),
                      });
                    }}
                  >
                    {say("移除选择", "Remove selection")}
                  </Button>
                </li>
              ))}
            </ul>
          </fieldset>
        </>
      )}
    </details>
  );
}
