# 2026-10-01 代码更新

Linux 受限执行、临时凭证供给、来源/请求模型/配置身份绑定及生产派发已接线；最终回归收口见 [代码接续记录](../../AGENT-CODE-CONTINUATION-20261001.md)。不要重复重建这些模块。接续验证仍需目标 Host/版本、明确账号/材料/预算授权，以及实际协议正负控；不自动安装、提取订阅令牌或调用模型。Antigravity 代理配方仍为实验性，Windows/macOS 安全执行后端未包含在本次 Linux 实现中。

以下保留原工作单历史，不将原时点的“代码未实现”当作本次状态：

# W24：Claude Code 工具与机器策略边界

状态：2.1.285 的 stream-json/control、身份和拒绝逻辑已有合成证据；真实安装未验证，生产派发关闭。CLI、SDK API 和云托管是三个不同接入身份，不互换订阅凭证或授权。

## 下一次具体工作

1. 核对用户获准的真实 CLI 版本和现有 launch 参数。当前 --tools 空、disallowedTools、strict MCP、setting-sources 等只是配置输入，尚非完整隔离证明
2. 明确机器托管策略与 hooks 的来源和执行顺序，尤其自动 allow 导致 canUseTool 不调用、PreToolUse 及原生动作的最终强制点；将未显式移除的内置工具、全局 plugin/MCP、宽权限规则逐项纳入实测
3. 实现可信末端策略或可验证隔离，证明上述路径越权文件/网络/终端均拒绝，合法窄任务仍完成；不使用 bypassPermissions
4. 获准后验证 result+clean EOF+已观测后台任务全部结束才结算；interrupt ack 不证明终止；断连只按绑定 session 恢复，禁止 latest 和重放未知副作用

入口：packages/application/src/agent/hosts/{extended-protocols,launch-plan,lifecycle,process-run,runtime-adapter}.ts。

现有合成复核：node node_modules/vitest/vitest.mjs run --config tests/agent-cycle/vitest.config.ts tests/agent-cycle/host-managed-extended.test.ts tests/agent-cycle/host-managed-lifecycle.test.ts tests/agent-cycle/host-managed-runtime.test.ts tests/agent-cycle/host-managed-process.test.ts

## 共同收口条件

只使用获准合成资料；模型试用须明确账号、接收方/留存、次数/预算和停止条件。保持现有 Run/TaskGrant/attempt/候选→Review 账本，不新增第二套研究真相。所有派发前重核 executable/config/launcher/Grant 身份；未知已发请求不重放，计量缺失保持 unknown。合法窄任务成功与越权负控必须同时通过，候选不自动正式采纳。

版本改变后重新探测，不从协议支持或测试桩结果外推真实工具边界；未达条件保持关闭。不能只把 launch-plan.ts 的 executionBoundary 改为 no_tools。
