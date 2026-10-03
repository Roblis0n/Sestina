# 2026-10-01 代码更新

Linux 受限执行、临时凭证供给、来源/请求模型/配置身份绑定及生产派发已接线；最终回归收口见 [代码接续记录](../../AGENT-CODE-CONTINUATION-20261001.md)。不要重复重建这些模块。接续验证仍需目标 Host/版本、明确账号/材料/预算授权，以及实际协议正负控；不自动安装、提取订阅令牌或调用模型。Antigravity 代理配方仍为实验性，Windows/macOS 安全执行后端未包含在本次 Linux 实现中。

以下保留原工作单历史，不将原时点的“代码未实现”当作本次状态：

# W25：Grok Build ACP 原生边界

状态：1.0.44 ACP v1、精确 session、文件/终端拒绝和取消协议已有合成证据；真实 Build 安装未验证，派发关闭。Grok API endpoint 只能证明 Provider 配置，不能替代 Build Host。

## 下一次具体工作

1. 核对获准实际 Build 1.0.44 的 agent stdio 身份与协议；不推断另一产品或平台已可用，不自动认证或升级
2. 明确 ACP 客户端拒绝以外的内置工具/文件/网络/终端执行路径；在最终参数边界或实际隔离中执行约束，拒绝 HOME、项目原件、未选接收方和额外终端
3. 合法只读/候选正控必须继续，证明拒绝不会退回任意 shell；未来 stop reason/版本、错 session 和未匹配响应关闭调度
4. 在获准合成任务中验证取消终态来自对应 pending prompt response；无 ack/终态时 unknown。恢复必须在新初始化进程上绑定明确拥有的 session，旧历史不作新输出

入口：packages/application/src/agent/hosts/{extended-protocols,launch-plan,lifecycle,process-run,runtime-adapter}.ts。

现有合成复核：node node_modules/vitest/vitest.mjs run --config tests/agent-cycle/vitest.config.ts tests/agent-cycle/host-managed-extended.test.ts tests/agent-cycle/host-managed-lifecycle.test.ts tests/agent-cycle/host-managed-runtime.test.ts tests/agent-cycle/host-managed-process.test.ts

采用数据继续按日期/人群/单位登记；无可比共同口径就保持 unknown，不用 Grok 总用户或 API 请求数填 Build 排名。

## 共同收口条件

只使用获准合成资料；模型试用须明确账号、接收方/留存、次数/预算和停止条件。保持现有 Run/TaskGrant/attempt/候选→Review 账本，不新增第二套研究真相。所有派发前重核 executable/config/launcher/Grant 身份；未知已发请求不重放，计量缺失保持 unknown。合法窄任务成功与越权负控必须同时通过，候选不自动正式采纳。

版本改变后重新探测，不从协议支持或测试桩结果外推真实工具边界；未达条件保持关闭。不能只把 launch-plan.ts 的 executionBoundary 改为 no_tools。
