import type { TrustedConfirmation } from "@sestina/application";
import { parseAgentHost } from "@sestina/core";
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const quotedField = (value: unknown) =>
  JSON.stringify(typeof value === "string" ? value : "");
const stringValue = (v:unknown, fallback="") => typeof v === "string" ? v : fallback;
export const trustedText = (value:string) => Array.from(value,character=>{
  const code=character.codePointAt(0)??0;
  return (code<32 && ![9,10,13].includes(code)) || code===127 || (code>=0x200b && code<=0x200f) || (code>=0x202a && code<=0x202e) || (code>=0x2060 && code<=0x206f) || code===0xfeff ? `[U+${code.toString(16).toUpperCase().padStart(4,"0")}]` : character;
}).join("");
export function confirmationCopy(input: TrustedConfirmation, language: string) {
  const en = language === "en";
  const labels: Record<string, readonly [string, string, string, string]> = {
    workflow_register_mutate:["保存这些本地作者文献记录？","Save these local author literature records?","确认并保存文献记录","Confirm and save literature records"],
    workflow_decide:["保存这些逐项人工裁定？","Save these human judgments?","保存人工裁定","Save judgments"],
    workflow_metadata_query:["发送这次文献元数据查询？","Send this bibliography metadata query?","发送这些查询字段","Send these query fields"],
    agent_approve:["批准这项研究任务的执行范围？","Approve this research task scope?","批准任务范围","Approve task scope"],
    agent_analysis_approve:["批准这个具体分析方案？","Approve this exact analysis plan?","批准分析方案","Approve analysis plan"],
    agent_direction:["更改这项任务的目标和范围？","Change this task's goal and scope?","确认任务调整","Confirm task direction"],
    agent_handoff:["向指定的本机会话交接候选任务？","Hand off candidates to this local session?","批准本次交接","Approve this handoff"],
    agent_host_connect:["探测这个已安装的助手入口？","Probe this installed assistant?","执行无模型握手","Run no-model handshake"],
    forget_material: ["忘记这份材料的所有版本？", "Forget all versions of this material?", "忘记材料", "Forget material"],
    commit: [
      "保存这次研究决定？",
      "Save this research decision?",
      "保存决定",
      "Save decision",
    ],
    start_attempt: [
      "发送已核对的内容？",
      "Send the checked content?",
      "发送本次请求",
      "Send this request",
    ],
    govern_memory: [
      "保存这次记忆修改？",
      "Save this memory change?",
      "保存记忆修改",
      "Save memory change",
    ],
    privacy_cleanup: [
      "清理列出的受管副本？",
      "Clean up the listed managed copies?",
      "清理这些副本",
      "Clean up these copies",
    ],
    enable_host_bridge: [
      "允许临时接收草稿？",
      "Allow temporary draft intake?",
      "允许接收草稿",
      "Allow draft intake",
    ],
  };
  const saved = object(input.snapshot),
    read = object(saved.read),
    review = object(read.review),
    manifest = object(saved.manifest),
    provider = object(manifest.provider);
  const memoryInput = object(saved.input);
  const forgetting = input.action === "govern_memory" && memoryInput.action === "forget";
  const retaining = input.action === "privacy_cleanup" && saved.copyAction === "retire";
  const label = forgetting
    ? ["忘记这条记忆？", "Forget this memory?", "忘记这条记忆", "Forget this memory"]
    : retaining
      ? ["保留副本并禁止恢复？", "Keep copies and block restore?", "保留副本并禁止恢复", "Keep copies and block restore"]
      : labels[input.action];
  if (!label) throw new Error("invalid_confirmation_action");
  const detail: string[] = [(en ? "Project: " : "项目：") + input.projectId];
  if (input.action === "agent_analysis_approve") detail.push(en ? "Exact input versions, variables, processing rules, code / selected visible notebook cells, environment, limits and output slots:" : "本次输入版本、变量、数据处理规则、代码／选定的可见 Notebook 单元、环境、资源上限和固定输出槽：", JSON.stringify(saved.preview, null, 2), en ? "This grants local execution only. Data and derived results may leave the machine only within the parent task's outbound permission. Results remain candidates for pending Review." : "本次仅批准本地执行。数据及派生结果只能在父任务的外发许可范围内发送。结果仍是待定审议候选。");
  if(input.action==="workflow_decide"||input.action==="workflow_metadata_query"||input.action==="workflow_register_mutate")detail.push(en?"Exact selected items, scope and consequences:":"本次真实选中项、范围与后果：",JSON.stringify(saved,null,2));
  if(input.action==="agent_host_connect")detail.push(en?"Run only version/help and isolated protocol initialization. No model prompt, account copy or access to existing sessions. Executable:":"仅执行版本、帮助与隔离协议初始化；不发送模型任务，不复制账号，不访问既有会话。可执行文件：",JSON.stringify(saved.input,null,2));
  if(["agent_approve","agent_direction","agent_handoff"].includes(input.action)) {
    const preview=object(saved.preview),run=object(preview.run);
    detail.push(en?"Delegated task: future requests run within this approved scope. They are not individually pre-reviewed. Results remain candidates until you adopt them in Review.":"任务范围授权：后续请求在本次批准的范围内执行，并非每条请求已由您逐字确认。产物始终是候选，正式采纳仍需您在审议中决定。",(en?"Goal: ":"任务目标：")+String(run.goal),en?"Full scope, recipient, source versions, expiry and total resource limits:":"完整范围、接收方、材料版本、有效期和总资源上限：",JSON.stringify(run.scope,null,2));
    if(object(run.scope).host) {
      const host = parseAgentHost(object(run.scope).host), execution = host.execution;
      detail.push(object(run.scope).managedPi
        ? (en ? "Independent Pi managed multi-step task in Windows LPAC. Only the listed Sestina tools and material versions are available. Future request bodies are not individually pre-approved: every exact body, result, model, recipient and authority generation is rechecked before sending. Request/token/time budgets accumulate across turns and recovery; the time limit starts at first approval and includes pauses. No automatic retry, warming, compaction or restart replay. API key stays in the parent session. Results remain candidates for pending Review. Loopback service is synthetic engineering evidence only."
          : "Windows LPAC 内的独立 Pi 受管多步任务。仅可使用列出的 Sestina 工具和材料版本。未来请求正文并未逐字预审；每次发送前重新核对精确正文、工具结果、模型、接收方和授权代次。请求／token／时间预算跨回合和恢复累计；时限从首次批准开始，包含暂停。没有自动重试、预热、压缩或重开重放。API 密钥仅留在主进程会话中。产物仍是待定审议候选。回环服务仅作为合成工程证据。")
        : execution?.boundary === "windows_lpac_brokered_v1"
        ? (en ? "Independent Pi in Windows LPAC: no direct network, disk writes or child processes. One model request through the parent broker; exact body below. API key stays in the parent session. No automatic retry, warming, compaction or resume. Results are candidates only. Loopback responses are synthetic engineering evidence, not real model acceptance. Remote retention and costs remain unverified."
          : "Windows LPAC 内的独立 Pi：无直接网络、磁盘写入或子进程权限。只允许通过主进程代理发送一次模型请求，完整请求体见下方。API 密钥仅保留在主进程会话中。无自动重试、预热、压缩或续跑。结果只形成候选。回环服务的响应属于合成工程证据，不是真实模型验收。远端留存和费用仍未经验证。")
        : (en?"External Host: approved context is handed to the exact selected executable/configuration. Internal model requests and retention are host-owned and not individually governed by Sestina. No existing account data is copied. The budget counts Sestina prompts, not the Host’s internal model calls or tokens; remote costs and retries are unknown.":"外部 Host：本次上下文交给指定可执行文件及配置；其内部模型请求和留存由 Host 管理，不等同于 Sestina 逐请求控制；不会复制现有账号资料。预算只计 Sestina 派发的提示，不代表 Host 内部模型调用或 token 硬上限；远端费用与重试未知。"));
      if (execution) {
        detail.push((en ? "Host execution boundary: " : "Host 执行边界：") + execution.boundary,
          (en ? "Host configuration reference: " : "Host 配置引用：") + execution.configurationId,
          (en ? "Requested model (unverified): " : "请求模型（未经验证）：") + (execution.requestedModel ?? (en ? "No model request configured" : "未配置模型请求")),
          (en ? "Runtime digest: " : "运行时摘要：") + execution.runtimeDigest);
        if (execution.network) detail.push(
          (en ? "Host network origin: " : "Host 网络目标：") + execution.network.origin,
          (en ? "Connections / bytes / milliseconds: " : "连接数／字节／毫秒：") + `${execution.network.maxConnections} / ${execution.network.maxBytes} / ${execution.network.maxDurationMs}`,
        );
        else detail.push(en ? "Host network: no permission granted." : "Host 网络：未授予权限。");
        if (execution.authentication) detail.push(
          (en ? "Credential reference (not the key): " : "凭证引用（不是密钥）：") + execution.authentication.credentialId,
          (execution.authentication.kind === "broker" ? (en ? "Parent broker credential: " : "主进程代理凭证：") : (en ? "Credential environment variable: " : "凭证环境变量：")) + execution.authentication.variable,
          (en ? "Credential generation: " : "凭证代次：") + String(execution.authentication.generation),
        );
        else detail.push(en ? "Host authentication: no permission granted." : "Host 身份验证：未授予权限。");
      } else detail.push(en ? "No Host network or authentication permission is granted." : "未授予 Host 网络或身份验证权限。");
    }
    if(preview.analysisPlan)detail.push(en?"Analysis plan, candidate code and actual backend capabilities:":"分析执行计划、候选代码与实际后端能力：",JSON.stringify(preview.analysisPlan,null,2));
    if(preview.outboundRequest)detail.push(en?"Exact outbound request (no credential value):":"完整外发请求（不含凭证值）：",JSON.stringify(preview.outboundRequest,null,2));
    if(input.action==="agent_direction")detail.push(en?"Requested direction (does not change the formal Research Brief):":"本次任务调整（不会修改正式 Research Brief）：",JSON.stringify(saved.input,null,2));
    if(input.action==="agent_handoff")detail.push(en?"This explicitly shares approved outbound source excerpts with the local session below. The holder of this temporary token may read that context and submit candidates only. Host lifecycle and further forwarding are not controlled or verified. Give the token only to this session.":"本次明确向下列本机会话提供允许外发的材料片段。临时令牌持有者只能读取该上下文并提交候选。Host 的生命周期与后续转发未受控、未验证。仅向指定会话提供令牌。",JSON.stringify(saved.input,null,2));
  }
  if (input.action === "commit" || input.action === "start_attempt") {
    detail.push(
      (en ? "Review: " : "审议：") + String(review.id),
      (en ? "Saved draft version: " : "已保存草稿版本：") +
        String(review.version),
    );
  }
  if (input.action === "commit") {
    const effects: Record<string, readonly [string, string]> = {
      patch_brief: ["修改 Brief", "Change Brief"],
      create_decision: ["保存决定", "Save decision"],
      create_or_resolve_issue: ["记录或处理问题", "Record or resolve issue"],
      add_evidence: ["添加证据", "Add evidence"],
      formal_direction_change: ["调整研究方向", "Change research direction"],
      record_only: ["仅记录本次处理结果", "Record this outcome only"],
      register_material: ["登记材料与初始版本", "Register material and first revision"],
      append_revision: ["追加不可变版本", "Append immutable revision"],
    };
    const effect = object(review.effectDraft);
    const kind = String(effect.effectKind ?? object(effect.payload).kind);
    detail.push(
      (en ? "Change: " : "修改：") +
        (effects[kind]?.[en ? 1 : 0] ??
          (en ? "The checked research change" : "已核对的研究修改")),
    );
    detail.push(
      en
        ? "This saves your decision. It does not establish that a research claim is true."
        : "这会保存你的决定，不表示研究主张已得到证实。",
    );
    if (Array.isArray(saved.sources)) for (const source of saved.sources) {
      const content=object(source), material=object(content.material), ref=object(content.sourceRef);
      detail.push((en ? "Material / cited passage: " : "材料／引用片段：")+stringValue(material.name));
      detail.push((en ? "Source: " : "来源：")+stringValue(material.sourceUrl,en?"Managed local copy; original unchanged":"受管本地副本；原件未改变"));
      if(ref.revisionId)detail.push((en?"Bound version: ":"绑定版本：")+stringValue(ref.revisionId)+"\n"+JSON.stringify(ref.locator));
      if(Array.isArray(material.gaps)&&material.gaps.length)detail.push((en?"Unparsed scope and limitations":"未解析范围与限制")+"\n"+material.gaps.join("\n"));
      detail.push((en?"Complete readable content":"完整可读正文")+"\n"+stringValue(content.text,en?"No readable full text has been obtained.":"尚未取得可读全文。"));
    }
    detail.push((en ? "Actual content and scope" : "实际正文与作用范围") + "\n" + JSON.stringify(effect.payload, null, 2));
    detail.push((en ? "Before / after; related sources and versions" : "变更前后；关联来源与版本") + "\n" + JSON.stringify(effect.preview, null, 2));
  } else if (input.action === "forget_material") {
    detail.push(en ? "This blocks source reading for every version. User-written research records and version identities remain. Use Privacy & network to clean up the listed managed files and backups; your external original stays untouched." : "这会停止读取该材料的所有版本。用户撰写的研究记录和版本身份保留。请在隐私与网络中清理列出的受管文件和备份；外部原件不受影响。");
    detail.push(JSON.stringify(saved,null,2));
  } else if (input.action === "start_attempt") {
    detail.push(
      (en ? "Destination: " : "发送目标：") + quotedField(provider.endpoint ?? provider.origin),
      (en ? "Model: " : "模型：") + quotedField(provider.model),
      (en ? "Credential binding (not the key): " : "凭证绑定版本（不是密钥）：") + quotedField(provider.credentialBinding),
      (en
        ? "Exact request size (UTF-8 bytes): "
        : "精确请求大小（UTF-8 字节）：") + String(manifest.exactRequestBytes),
    );
    detail.push(
      en
        ? "The selected research content will leave this application. The full request is listed in the Review. This sends it once; an uncertain result will not be resent automatically."
        : "已选择的研究内容将发出本应用。完整请求列在审议页。本次只发送一次；结果不确定时不会自动重发。",
    );
    detail.push(
      (en ? "Request hash: " : "请求核对标识：") +
        String(manifest.exactRequestHash),
    );
    detail.push((en ? "Exact request (plain text)" : "精确请求（纯文本）") + "\n" + String(manifest.exactRequestBody));
  } else if (input.action === "privacy_cleanup") {
    const plan = object(saved.plan);
    if (Array.isArray(plan.files)) detail.push((en ? "Managed files: " : "受管文件数量：") + String(plan.files.length));
    if (Array.isArray(plan.blocked) && plan.blocked.length) detail.push((en ? "Unverifiable locations: " : "无法核对的位置数量：") + String(plan.blocked.length));
    detail.push(
      retaining
        ? en
          ? "The files will remain and may still contain forgotten content. Sestina will block restoring these copies. This does not delete them."
          : "文件会保留，可能仍含已忘记的内容。Sestina 会禁止恢复这些副本。本次不会删除文件。"
        : en
          ? "The listed deletion cannot be undone here. Copies outside the managed scope are not included."
          : "列出的删除无法在此撤销。受管范围之外的副本不在本次清理中。",
    );
  } else if (input.action === "govern_memory") {
    if (typeof memoryInput.itemId === "string") detail.push(
      (en ? "Selected memory: " : "所选记忆：") + quotedField(memoryInput.itemId),
      (en ? "Saved version: " : "已保存版本：") + String(memoryInput.expectedVersion),
    );
    detail.push(
      forgetting
        ? en
          ? "This clears the selected local content and cannot be undone here. Managed copies may require separate cleanup."
          : "这会清除所选本地内容，无法撤销。受管副本可能还需单独清理。"
        : en
          ? "This saves the selected memory change. Memory remains context and does not become Evidence."
          : "这会保存所选记忆修改。记忆仍是上下文，不会变成证据。",
    );
  } else if(!["agent_host_connect", "agent_approve", "agent_analysis_approve", "agent_direction", "agent_handoff"].includes(input.action))
    detail.push(
      en
        ? "For 10 minutes, the holder can submit drafts and read their status. It cannot send to a Provider or save research decisions. Closing the project or restarting disables access."
        : "10 分钟内，持有者可提交草稿并查看其状态，不能调用模型服务或保存研究决定。关闭项目或重启后，访问立即失效。",
    );
  detail.push(
    (en ? "Confirmation binding: " : "本次确认标识：") + input.bindingHash,
  );
  if (!["commit", "start_attempt"].includes(input.action)) detail.push(JSON.stringify(saved, null, 2));
  return {
    message: label[en ? 1 : 0],
    detail: trustedText(detail.join("\n\n")),
    buttons: [en ? "Cancel" : "取消", label[en ? 3 : 2]],
  };
}
