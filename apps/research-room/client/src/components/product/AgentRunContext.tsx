import { useEffect, useState } from "react";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import { decodeLocalJson, type LocalJson } from "../../api/kernel-dto.js";
import type { AgentDetailDto } from "../../api/agent-dto.js";
import { Button } from "../primitives/Button.js";
import { KernelMemoryPanel } from "./KernelMemoryPanel.js";
import { contextReason } from "./AgentContextSelection.js";
import { readableKernelValue } from "./kernel-copy.js";

interface ContextProjection {
  schemaVersion: "1.0.0";
  included: {
    kind: string;
    id: string;
    version: number;
    content: LocalJson;
    authority: string;
    sources: LocalJson[];
  }[];
  excluded: { kind: string; id: string; reason: string }[];
  sources: LocalJson[];
  unknowns: string[];
}
export function AgentRunContext({
  detail,
  en,
}: {
  detail: AgentDetailDto;
  en: boolean;
}) {
  const [invalidated, setInvalidated] = useState(false);
  useEffect(() => {
    setInvalidated(false);
  }, [detail]);
  useEffect(() => {
    const invalidate = () => {
      setInvalidated(true);
    };
    const channel = new BroadcastChannel("sestina-kernel-context");
    channel.onmessage = invalidate;
    window.addEventListener("sestina-kernel-context", invalidate);
    return () => {
      channel.close();
      window.removeEventListener("sestina-kernel-context", invalidate);
    };
  }, []);
  const preview = invalidated
    ? undefined
    : (detail as unknown as { context?: ContextProjection }).context;
  const used = invalidated
    ? undefined
    : (
        detail as unknown as {
          contextUsed?: {
            attemptId: string;
            state: string;
            contextBundle: ContextProjection;
            compression: {
              method: string;
              inputBytes: number;
              outputBytes: number;
              omitted: unknown;
              summaryAttemptId?: string | null;
            } | null;
          } | null;
        }
      ).contextUsed;
  const context = used?.contextBundle;
  const compression = used?.compression;
  const say = (zh: string, english: string) => (en ? english : zh);
  const requestStates: Record<string, string> = {
    unknown: say(
      "派发结果未知，不能确认送达",
      "Dispatch outcome unknown; delivery is not confirmed",
    ),
    dispatch_intent_saved: say(
      "派发意图已保存，尚不能确认送达",
      "Dispatch intent saved; delivery is not confirmed",
    ),
    sent: say(
      "已记录发送，尚未确认响应",
      "Send recorded; response not confirmed",
    ),
    response_received: say("已记录收到响应", "Response received and recorded"),
    settled: say("请求账本已结算", "Request ledger settled"),
  };
  return (
    <details className="agent-run-context">
      <summary>
        {say("请求上下文与使用记录", "Request context and usage records")}
      </summary>
      <h3>{say("最近一次请求记录", "Most recent request record")}</h3>
      {!context ? (
        <p>
          {invalidated
            ? say(
                "上下文已变化，正在核对当前权限。",
                "Context changed; current permissions are being checked.",
              )
            : say(
                "尚无已派发请求的上下文使用记录。",
                "No context-use record is available for a dispatched request yet.",
              )}
        </p>
      ) : (
        <>
          <p>
            {say(
              "下列内容来自已记录的请求尝试，发送及响应状态以账本记录为准。正式约束与派生记忆分别标注，当前查看仍受隐私与遗忘规则约束。",
              "These items come from a recorded request attempt; the ledger states whether sending and a response were observed. Formal constraints and derived memories remain separate, and current privacy and forgetting rules apply to viewing.",
            )}
          </p>
          <p>
            {say("请求记录", "Request record")}: {used.attemptId} ·{" "}
            {requestStates[used.state] ?? used.state}
          </p>
          {compression ? (
            <p>
              {say("压缩方式", "Compression")}:{" "}
              {compression.summaryAttemptId ||
              compression.method === "model_summary"
                ? say("模型摘要", "Model summary")
                : compression.method === "unchanged"
                  ? say("未压缩", "Uncompressed")
                  : say("确定性裁剪", "Deterministic trimming")}{" "}
              · {compression.inputBytes} → {compression.outputBytes}{" "}
              {say("字节", "bytes")}
            </p>
          ) : (
            <p>{say("压缩记录不可用", "Compression record unavailable")}</p>
          )}
          <h3>{say("已采用", "Included")}</h3>
          {!context.included.length && (
            <p>
              {say("未采用额外上下文。", "No additional context was included.")}
            </p>
          )}
          <ul>
            {context.included.map((item) => (
              <li key={`${item.kind}:${item.id}`}>
                <strong>
                  {item.authority === "canonical"
                    ? say("正式研究约束", "Formal research constraint")
                    : say(
                        "工作记忆，非正式事实",
                        "Working memory, not a formal fact",
                      )}
                </strong>{" "}
                · {item.id} · {say("版本", "Version")} {item.version}
                <pre className="kernel-json">
                  {readableKernelValue(item.content, en)}
                </pre>
                {item.sources.length > 0 && (
                  <details>
                    <summary>
                      {say("来源版本与位置", "Source revisions and locations")}
                    </summary>
                    <pre className="kernel-json">
                      {JSON.stringify(item.sources, null, 2)}
                    </pre>
                  </details>
                )}
              </li>
            ))}
          </ul>
          <h3>{say("已排除", "Excluded")}</h3>
          {!context.excluded.length && (
            <p>{say("没有排除记录。", "No exclusions recorded.")}</p>
          )}
          <ul>
            {context.excluded.map((item, index) => (
              <li key={`${item.kind}:${item.id}:${index}`}>
                {item.id} · {contextReason(item.reason, en)}
              </li>
            ))}
          </ul>
          {context.unknowns.length > 0 && (
            <>
              <h3>{say("尚不确定", "Unknown")}</h3>
              <ul>
                {context.unknowns.map((item, index) => (
                  <li key={index}>{contextReason(item, en)}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      {preview && (
        <details>
          <summary>
            {say(
              "下次请求可用性预览（不是已发送记录）",
              "Next-request availability preview (not a send record)",
            )}
          </summary>
          <p>
            {say(
              "这份预览会随来源、目标和权限变化；发送前重新核验。",
              "This preview changes with sources, goals and permissions and is checked again before sending.",
            )}
          </p>
          <h4>{say("当前可选用", "Currently available")}</h4>
          <ul>
            {preview.included.map((item) => (
              <li key={`${item.kind}:${item.id}`}>
                {item.id} · {say("版本", "Version")} {item.version}
                <pre className="kernel-json">
                  {readableKernelValue(item.content, en)}
                </pre>
              </li>
            ))}
          </ul>
          <h4>{say("当前排除及原因", "Currently excluded and reasons")}</h4>
          <ul>
            {preview.excluded.map((item, index) => (
              <li key={`${item.id}:${index}`}>
                {item.id} · {contextReason(item.reason, en)}
              </li>
            ))}
          </ul>
          {preview.unknowns.length > 0 && (
            <ul>
              {preview.unknowns.map((item, index) => (
                <li key={index}>{contextReason(item, en)}</li>
              ))}
            </ul>
          )}
        </details>
      )}
    </details>
  );
}

export function AgentMemoryProposal({
  projectId,
  runId,
  candidateId,
  en,
  disabled,
  readOnly = false,
}: {
  projectId: string;
  runId: string;
  candidateId: string;
  en: boolean;
  disabled: boolean;
  readOnly?: boolean;
}) {
  const [proposal, setProposal] = useState<{
    projectStateRevision: number;
    input: Record<string, LocalJson>;
  }>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pendingKey = `kernel-pending-agent-memory:${projectId}:${runId}:${candidateId}`;
  const [saved, setSaved] = useState(false),
    [pending, setPending] = useState<string | undefined>(
      () => sessionStorage.getItem(pendingKey) ?? undefined,
    );
  const say = (zh: string, english: string) => (en ? english : zh);
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (error) {
      const reasons =
        error instanceof ResearchRoomApiError
          ? [error.code, ...error.reasons]
              .filter((reason) =>
                [
                  "memory_producer_unproven",
                  "memory_retention_not_authorized",
                ].includes(reason),
              )
              .map((reason) => contextReason(reason, en))
          : [];
      setError(
        reasons.length
          ? [...new Set(reasons)].join(" ")
          : say(
              "操作未完成，候选仍保留。若保存结果未知，请先查询原操作。",
              "The operation did not finish; the candidate is retained. If the save outcome is unknown, look up the original operation first.",
            ),
      );
    } finally {
      setBusy(false);
    }
  }
  function completed() {
    setPending(undefined);
    setProposal(undefined);
    setSaved(true);
    sessionStorage.removeItem(`kernel-pending-memory:${projectId}`);
    sessionStorage.removeItem(pendingKey);
    const channel = new BroadcastChannel("sestina-kernel-context");
    channel.postMessage({ projectId });
    channel.close();
    window.dispatchEvent(
      new CustomEvent("sestina-kernel-context", { detail: { projectId } }),
    );
  }
  return (
    <div>
      <Button
        disabled={disabled || busy || !!pending || saved}
        onClick={() => {
          void act(async () => {
            setProposal(
              (await researchRoomApi.kernel(
                projectId,
                "agent_memory_proposal",
                { input: { runId, candidateId } },
                decodeLocalJson,
              )) as unknown as NonNullable<typeof proposal>,
            );
          });
        }}
      >
        {say("预览研究记忆候选", "Preview research memory proposal")}
      </Button>
      {error && <p role="alert">{error}</p>}
      {proposal && (
        <section
          aria-label={say(
            "研究记忆候选预览",
            "Research memory proposal preview",
          )}
        >
          <p>
            {say(
              "保留 Agent 产生者、任务及材料来源。保存仅创建记忆候选，仍需您在下方选择“开始使用”。",
              "The agent producer, task and material sources are preserved. Saving creates a memory candidate; select Use this below to confirm it.",
            )}
          </p>
          <pre className="kernel-json">
            {readableKernelValue(proposal.input.content ?? null, en)}
          </pre>
          <details>
            <summary>
              {say(
                "来源、适用范围与保留规则",
                "Sources, applicability and retention",
              )}
            </summary>
            <pre className="kernel-json">
              {JSON.stringify(
                {
                  origin: proposal.input.origin,
                  source: proposal.input.source,
                  retention: proposal.input.retention,
                  outboundPolicy: proposal.input.outboundPolicy,
                },
                null,
                2,
              )}
            </pre>
          </details>
          <Button
            disabled={disabled || busy || !!pending}
            onClick={() => {
              void act(async () => {
                const commandId = `memory:${crypto.randomUUID()}`;
                setPending(commandId);
                sessionStorage.setItem(
                  `kernel-pending-memory:${projectId}`,
                  commandId,
                );
                sessionStorage.setItem(pendingKey, commandId);
                await researchRoomApi.kernel(
                  projectId,
                  "govern_memory",
                  {
                    commandId,
                    expectedRevision: proposal.projectStateRevision,
                    input: proposal.input,
                  },
                  decodeLocalJson,
                );
                completed();
              });
            }}
          >
            {say("保存为记忆候选", "Save memory candidate")}
          </Button>
          <Button
            disabled={busy || !!pending}
            onClick={() => {
              setProposal(undefined);
            }}
          >
            {say("暂不保留，继续任务", "Continue without retaining")}
          </Button>
        </section>
      )}
      {pending && (
        <Button
          disabled={busy}
          onClick={() => {
            void act(async () => {
              const result = await researchRoomApi.kernel(
                projectId,
                "lookup",
                { authorityCommandId: pending },
                decodeLocalJson,
              );
              if (result) completed();
              else {
                sessionStorage.removeItem(`kernel-pending-memory:${projectId}`);
                sessionStorage.removeItem(pendingKey);
                setPending(undefined);
                setProposal(undefined);
                setError(
                  say(
                    "未找到保存记录。请重新预览当前版本后再决定。",
                    "No saved operation was found. Preview the current revision before deciding again.",
                  ),
                );
              }
            });
          }}
        >
          {say("查询记忆保存结果", "Look up memory save result")}
        </Button>
      )}
      {saved && (
        <>
          <p role="status">
            {say(
              "记忆候选已保存；确认后才可供后续任务选择。",
              "The memory candidate is saved. Confirm it before selecting it for another task.",
            )}
          </p>
          <KernelMemoryPanel projectId={projectId} en={en} embedded readOnly={readOnly} />
        </>
      )}
    </div>
  );
}
