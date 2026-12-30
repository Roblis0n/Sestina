import { useEffect, useRef, useState } from "react";
import {
  decodeDesktopHostExecutionStatus,
  type DesktopHostExecutionStatus,
  type DesktopHostProduct,
} from "@sestina/application-ports";
import { researchRoomApi } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import { Button } from "../primitives/Button.js";

/** The research renderer never receives or asks for the API key itself. */
export function AgentHostExecutionSettings({
  projectId,
  product,
  en,
  onChanged,
  windowsPi = false,
}: {
  projectId: string;
  product: DesktopHostProduct;
  en: boolean;
  onChanged: () => Promise<void>;
  windowsPi?: boolean;
}) {
  const [networkEnabled, setNetworkEnabled] = useState(false),
    [origin, setOrigin] = useState(""),
    [requestedModel, setRequestedModel] = useState(""),
    [connections, setConnections] = useState(windowsPi ? 1 : 2),
    [bytes, setBytes] = useState(1048576),
    [duration, setDuration] = useState(60000),
    [useCredential, setUseCredential] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [status, setStatus] = useState<DesktopHostExecutionStatus | null>(null);
  const epoch = useRef(0);
  useEffect(() => {
    epoch.current++;
    return () => {
      epoch.current++;
    };
  }, [projectId, product]);
  const say = (zh: string, english: string) => (en ? english : zh);

  async function act(action: "status" | "configure" | "clear") {
    if (busy) return;
    const requestEpoch = ++epoch.current;
    setBusy(true);
    setError("");
    try {
      const bridge = desktop();
      if (!bridge) throw Error("desktop_unavailable");
      const session = await researchRoomApi.kernelSession();
      if (session.projectId !== projectId || requestEpoch !== epoch.current)
        throw Error("session_changed");
      const reply = await bridge.methods.hostExecutionSettings({
        action,
        product,
        projectId,
        sessionGeneration: session.sessionGeneration,
        ...(action === "configure"
          ? {
              network: networkEnabled
                ? {
                    origin,
                    maxConnections: connections,
                    maxBytes: bytes,
                    maxDurationMs: duration,
                  }
                : null,
              useCredential: networkEnabled && useCredential,
              requestedModel: networkEnabled ? requestedModel : null,
            }
          : {}),
      });
      if (requestEpoch !== epoch.current) return;
      if (!reply.ok) throw Error(reply.error?.code ?? "operation_failed");
      setStatus(decodeDesktopHostExecutionStatus(reply.value));
      if (action !== "status") await onChanged();
    } catch (failure) {
      if (requestEpoch !== epoch.current) return;
      const code =
        failure instanceof Error ? failure.message : "operation_failed";
      setError(
        code === "confirmation_declined"
          ? say(
              "已取消，未保存新配置。",
              "Cancelled; no new configuration saved.",
            )
          : code === "session_changed"
            ? say(
                "项目会话已变化，请重新检查配置。",
                "The project session changed. Check the configuration again.",
              )
            : code === "host_execution_boundary_unverified" ||
                code === "host_version_unsupported" ||
                code === "host_capability_missing"
              ? say(
                  "此平台或 Host 版本缺少可验证执行边界，执行未启用。",
                  "This platform or Host version lacks a verified execution boundary. Execution is not enabled.",
                )
              : say(
                  "配置未保存。请核对已探测的 Host、完整 HTTPS 来源和限额。密钥只能在原生窗口输入。",
                  "Configuration was not saved. Check the probed Host, exact HTTPS origin, and limits. Enter keys only in the native dialog.",
                ),
      );
    } finally {
      if (requestEpoch === epoch.current) setBusy(false);
    }
  }
  return (
    <details>
      <summary>
        {say("本次会话的网络与 API 凭证", "Session network and API credential")}
      </summary>
      <p>
        {say(
          "仅保存于内存，关闭项目、页面导航、挂起或退出时清除。配置变化会暂停运行任务并使此 Host 的旧授权失效。保存不调用模型，任务仍须单独授权。",
          "Kept in memory only; cleared on project close, navigation, suspension, or exit. Configuration changes pause running tasks and invalidate this Host’s old approvals. Saving makes no model call; tasks need separate approval.",
        )}
      </p>
      <fieldset disabled={busy}>
        <legend>
          {say("此 Host 的受限外发", "Bounded outbound access for this Host")}
        </legend>
        <label>
          <input
            type="checkbox"
            checked={networkEnabled}
            onChange={(e) => {
              setNetworkEnabled(e.target.checked);
              if (!e.target.checked) setUseCredential(false);
            }}
          />
          {windowsPi ? say("允许一个明确接收方（或本地合成服务）", "Allow one exact recipient (or local synthetic service)") : say("允许一个明确的 HTTPS 来源", "Allow one exact HTTPS origin")}
        </label>
        {networkEnabled && (
          <>
            <p>
              {windowsPi ? say("独立 Pi 1.12.0：当前接受 https://api.openai.com，或明确标记的 http://127.0.0.1:端口 合成工程服务。子进程没有直接网络权限；由主进程核对批准正文后发送一次请求，凭证保留在主进程内存中。订阅登录未接通。", "Standalone Pi 1.12.0 accepts https://api.openai.com or an explicitly labeled http://127.0.0.1:port synthetic engineering service. The child has no direct network access. The main process checks the approved body and sends one request, keeping credentials in memory. Subscription login is unavailable.") : say(
                "当前只接受已核验配方的官方来源：Codex 使用 api.openai.com；Claude 使用 api.anthropic.com；Grok 使用 api.x.ai；Pi 可使用这三者或 generativelanguage.googleapis.com。Antigravity 使用 generativelanguage.googleapis.com，其代理兼容性尚未验证，属于实验性配方。其他来源未启用。",
                "Current recipes accept exact official origins only: Codex uses api.openai.com; Claude uses api.anthropic.com; Grok uses api.x.ai; Pi supports these or generativelanguage.googleapis.com. Antigravity uses generativelanguage.googleapis.com with experimental, unverified proxy compatibility. Other origins remain unavailable.",
              )}
            </p>
            <label>
              {windowsPi ? say("接收方来源（不含路径）", "Recipient origin (no path)") : say("HTTPS 来源（不含路径）", "HTTPS origin (no path)")}
              <input
                type="url"
                value={origin}
                placeholder="https://api.example.org"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setOrigin(e.target.value);
                }}
              />
            </label>
            <label>
              {say(
                "请求模型标识（实际模型未经核验）",
                "Requested model identifier (actual model unverified)",
              )}
              <input
                value={requestedModel}
                maxLength={128}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setRequestedModel(e.target.value);
                }}
              />
            </label>
            <label>
              {windowsPi ? say("单次请求（无重试）", "One request (no retry)") : say("最多连接数（1–8）", "Maximum connections (1–8)")}
              <input
                type="number"
                min={1}
                max={windowsPi ? 1 : 8}
                disabled={windowsPi}
                step={1}
                value={connections}
                onChange={(e) => {
                  setConnections(e.target.valueAsNumber);
                }}
              />
            </label>
            <label>
              {say(
                "最多双向字节数（1–16777216）",
                "Maximum combined bytes (1–16777216)",
              )}
              <input
                type="number"
                min={1}
                max={16777216}
                step={1}
                value={bytes}
                onChange={(e) => {
                  setBytes(e.target.valueAsNumber);
                }}
              />
            </label>
            <label>
              {say(
                "最长连接窗口（毫秒，1–300000）",
                "Maximum connection window (milliseconds, 1–300000)",
              )}
              <input
                type="number"
                min={1}
                max={300000}
                step={1}
                value={duration}
                onChange={(e) => {
                  setDuration(e.target.valueAsNumber);
                }}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={useCredential}
                onChange={(e) => {
                  setUseCredential(e.target.checked);
                }}
              />
              {say(
                "在独立原生窗口输入自己的 API 密钥（当前联网配方必需）",
                "Enter my own API key in the separate native dialog (required for current network recipes)",
              )}
            </label>
            <p>
              {say(
                "不会读取订阅账户令牌、已有 Provider 凭证或 Host 的全局配置。密钥不会进入研究窗口。",
                "Subscription tokens, existing Provider credentials, and global Host settings are not read. The key never enters the research window.",
              )}
            </p>
          </>
        )}
        <Button onClick={() => void act("configure")}>
          {say(
            "原生确认后使用此会话配置",
            "Confirm session configuration in native dialog",
          )}
        </Button>
        <Button onClick={() => void act("status")}>
          {say("检查会话配置", "Check session configuration")}
        </Button>
        <Button variant="danger" onClick={() => void act("clear")}>
          {say(
            "清除会话配置与凭证",
            "Clear session configuration and credential",
          )}
        </Button>
      </fieldset>
      {status && (
        <p role="status">
          {status.configured
            ? say(
                "已配置，仅本次项目会话有效",
                "Configured for this project session only",
              )
            : say("未配置", "Not configured")}{" "}
          · {status.network?.origin ?? say("网络禁用", "Network disabled")} ·{" "}
          {status.requestedModel && (
            <>
              {say("请求模型", "Requested model")}: {status.requestedModel}{" "}
              ·{" "}
            </>
          )}
          {status.credentialConfigured
            ? say("原生输入的凭证可用", "Native-entered credential available")
            : say("无凭证", "No credential")}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
