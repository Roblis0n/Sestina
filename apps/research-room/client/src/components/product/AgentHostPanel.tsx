import { useState } from "react";
import { researchRoomApi } from "../../api/client.js";
import { decodeLocalJson } from "../../api/kernel-dto.js";
import { Button } from "../primitives/Button.js";
import type { DesktopHostProduct } from "@sestina/application-ports";
import { AgentHostExecutionSettings } from "./AgentHostExecutionSettings.js";
interface HostCard {
  product: string;
  version: string | null;
  installation: string;
  connected: boolean;
  executable: string | null;
  capabilities: Record<
    string,
    { support: string; evidence: string; version: string }
  >;
}
export function AgentHostPanel({
  projectId,
  en,
  onSelect,
  onExecutionSelect,
}: {
  projectId: string;
  en: boolean;
  onSelect: (product: string) => void;
  onExecutionSelect?: (product: string) => void;
}) {
  const [hosts, setHosts] = useState<HostCard[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [path, setPath] = useState("");
  const names: Record<string, string> = {
    "chatgpt-desktop": "ChatGPT desktop",
    "codex-app": "Codex app",
    "codex-cli": "Codex CLI",
    antigravity: "Antigravity",
    "pi-cli": "Pi CLI",
    "claude-code-cli": "Claude Code CLI",
    "grok-build": "Grok Build",
  };
  const say = (zh: string, english: string) => (en ? english : zh);
  const capabilityNames: Record<string, string> = {
    readContext: say("读取选定上下文", "Read selected context"),
    submitCandidate: say("提交候选", "Submit candidates"),
    start: say("启动模型任务", "Start model task"),
    events: say("观察运行事件", "Observe events"),
    steer: say("运行中转向", "Steer"),
    cancel: say("请求取消", "Request cancellation"),
    resume: say("准确会话恢复", "Exact session resume"),
    usage: say("用量观测", "Usage"),
    permissions: say("工具与网络约束", "Tool and network control"),
  };
  const evidenceNames: Record<string, string> = {
    supported: say("协议支持", "Protocol supported"),
    unsupported: say("不支持", "Unsupported"),
    unknown: say("未知", "Unknown"),
    documented: say("文档记载，未本机验证", "Documented, not locally verified"),
    probed_synthetic: say("合成协议通过", "Synthetic protocol passed"),
  };
  const act = async (
    action: "agent_hosts" | "agent_host_connect" | "agent_host_disconnect",
    input?: Record<string, string>,
  ) => {
    setBusy(true);
    setError("");
    try {
      const result = await researchRoomApi.kernel(
        projectId,
        action,
        input ? { input } : {},
        decodeLocalJson,
      );
      if (Array.isArray(result)) setHosts(result as unknown as HostCard[]);
      else
        setHosts(
          (await researchRoomApi.kernel(
            projectId,
            "agent_hosts",
            {},
            decodeLocalJson,
          )) as unknown as HostCard[],
        );
    } catch {
      setError(
        say(
          "连接未建立。请检查安装入口或使用下方候选交接；不会自动安装或调用模型。",
          "Connection was not established. Check the executable or use candidate handoff below. No automatic installation or model call.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <details>
      <summary>
        {say("外部助手接入与能力", "External assistants and capabilities")}
      </summary>
      <p>
        {say(
          "内嵌 Pi 0.87.0 使用已批准的模型连接。外部助手使用自己的账号与留存规则；这里只探测安装和隔离握手，模型调用尚未验证。",
          "Embedded Pi 0.87.0 uses the approved model connection. External assistants own their accounts and retention. Discovery and isolated handshake do not verify model execution.",
        )}
      </p>
      <Button disabled={busy} onClick={() => void act("agent_hosts")}>
        {say("发现本机入口", "Discover local entry points")}
      </Button>
      <label>
        {say(
          "可选：指定已安装可执行文件（用于连接探测）",
          "Optional installed executable for connection probing",
        )}
        <input
          value={path}
          onChange={(e) => {
            setPath(e.target.value);
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {hosts.map((h) => (
        <section key={h.product} aria-label={names[h.product]}>
          <h3>{names[h.product]}</h3>
          <p>
            {h.version ?? say("版本未知", "Version unknown")} ·{" "}
            {h.installation === "found"
              ? say("已找到安装入口", "Entry point found")
              : say("安装待确认", "Installation unknown")}{" "}
            ·{" "}
            {h.connected
              ? say("隔离协议已连接", "Isolated protocol connected")
              : say("未连接", "Disconnected")}
          </p>
          <p>
            {say(
              "可用：选定上下文交接、候选导入。任务执行按所选 Host 的能力与隔离检查决定；外部留存和真实模型调用尚未验证。",
              "Available: selected context handoff and candidate intake. Execution depends on this Host’s capability and isolation checks; external retention and model calls remain unverified.",
            )}
          </p>
          <Button
            onClick={() => {
              onSelect(h.product);
            }}
          >
            {say("选择用于候选交接", "Select for candidate handoff")}
          </Button>
          {["codex-cli", "pi-cli", "antigravity", "claude-code-cli", "grok-build"].includes(h.product) && (
            <Button
              disabled={busy || (!h.executable && !path)}
              onClick={() =>
                void act("agent_host_connect", {
                  product: h.product,
                  executable: path.length ? path : (h.executable ?? ""),
                })
              }
            >
              {say(
                "探测可用协议（不调用模型）",
                "Probe available protocol (no model call)",
              )}
            </Button>
          )}
          {h.version && ["codex-cli", "pi-cli", "antigravity", "claude-code-cli", "grok-build"].includes(h.product) && <AgentHostExecutionSettings key={`${projectId}:${h.product}`} projectId={projectId} product={h.product as DesktopHostProduct} en={en} onChanged={() => act("agent_hosts")} />}
          {h.version && onExecutionSelect && <Button disabled={busy || !h.executable} onClick={()=>{onExecutionSelect(h.product);}}>{say("选为任务执行 Host（需单独授权与能力核验）", "Select execution Host (separate approval and capability check)")}</Button>}
          {h.connected && (
            <Button
              disabled={busy}
              onClick={() =>
                void act("agent_host_disconnect", { product: h.product })
              }
            >
              {say("断开探测连接（不会取消研究任务）", "Disconnect probe (does not cancel research tasks)")}
            </Button>
          )}
          <details>
            <summary>
              {say(
                "查看逐项协议能力与证据",
                "Inspect protocol capability evidence",
              )}
            </summary>
            <dl>
              {Object.entries(h.capabilities).map(([key, c]) => (
                <div key={key}>
                  <dt>{capabilityNames[key] ?? key}</dt>
                  <dd>
                    {evidenceNames[c.support] ?? c.support} ·{" "}
                    {evidenceNames[c.evidence] ?? c.evidence} · {c.version}
                  </dd>
                </div>
              ))}
            </dl>
            <p>
              {say(
                "协议支持与产品受管执行是不同状态。实验字段未启用；桌面产品不继承 CLI 的生命周期能力。",
                "Protocol support is separate from managed execution. Experimental fields are disabled; desktop products do not inherit CLI lifecycle capabilities.",
              )}
            </p>
          </details>
        </section>
      ))}
    </details>
  );
}
