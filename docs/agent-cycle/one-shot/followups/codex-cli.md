# 2026-10-01 代码更新

Linux 受限执行、临时凭证供给、来源/请求模型/配置身份绑定及生产派发已接线；最终回归收口见 [代码接续记录](../../AGENT-CODE-CONTINUATION-20261001.md)。不要重复重建这些模块。接续验证仍需目标 Host/版本、明确账号/材料/预算授权，以及实际协议正负控；不自动安装、提取订阅令牌或调用模型。Antigravity 代理配方仍为实验性，Windows/macOS 安全执行后端未包含在本次 Linux 实现中。

以下保留原工作单历史，不将原时点的“代码未实现”当作本次状态：

# W12：Codex CLI 原生执行边界

状态：实现/集成缺口，生产派发关闭；不是只缺一次付费调用许可。当前观测安装为 0.159.0-alpha.7；协议层也保留 0.155.0-alpha.16.4，但较旧固定协议不代表本次现场验证。ChatGPT desktop/Codex app 另见 desktop-interfaces.md。

## 下一次具体工作

1. 对选定 0.159.0-alpha.7 可执行文件重做版本/help 与 App Server schema 身份核对，不读取旧会话或凭证
2. 在 thread/start 的 read-only/untrusted 之外，列出该版本所有可达原生文件、终端、网络、MCP/插件与策略入口，并实现可信最终参数检查或经实测的 OS 隔离；现在仅拒绝协议审批和自有 PID 命名空间不足以约束它们
3. 用真实进程分别证明窄任务成功与 HOME/项目原件写入、额外接收方、自动允许策略、子进程逃逸被实际拒绝；不能只观察 UI deny
4. 在获准模型任务中核对确切 thread/turn、interrupt 无终止时 unknown、累计/迟到用量保留、取消仅结束自有树、重开不重发，再做候选→Review→用户 Receipt

入口：packages/application/src/agent/hosts/{protocol,launch-plan,process-run,process-isolation,runtime-adapter,registry}.ts。

现有合成复核：node node_modules/vitest/vitest.mjs run --config tests/agent-cycle/vitest.config.ts tests/agent-cycle/host-adapters.test.ts tests/agent-cycle/host-managed-lifecycle.test.ts tests/agent-cycle/host-managed-runtime.test.ts tests/agent-cycle/host-managed-process.test.ts tests/agent-cycle/host-application-routing.test.ts

## 共同收口条件

只使用获准合成资料；模型试用须明确账号、接收方/留存、次数/预算和停止条件。保持现有 Run/TaskGrant/attempt/候选→Review 账本，不新增第二套研究真相。所有派发前重核 executable/config/launcher/Grant 身份；未知已发请求不重放，计量缺失保持 unknown。合法窄任务成功与越权负控必须同时通过，候选不自动正式采纳。

版本改变后重新探测，不从协议支持或测试桩结果外推真实工具边界；未达条件保持关闭。不能只把 launch-plan.ts 的 executionBoundary 改为 no_tools。
