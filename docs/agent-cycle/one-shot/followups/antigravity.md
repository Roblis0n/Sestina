# 2026-10-01 代码更新

Linux 受限执行、临时凭证供给、来源/请求模型/配置身份绑定及生产派发已接线；最终回归收口见 [代码接续记录](../../AGENT-CODE-CONTINUATION-20261001.md)。不要重复重建这些模块。接续验证仍需目标 Host/版本、明确账号/材料/预算授权，以及实际协议正负控；不自动安装、提取订阅令牌或调用模型。Antigravity 代理配方仍为实验性，Windows/macOS 安全执行后端未包含在本次 Linux 实现中。

以下保留原工作单历史，不将原时点的“代码未实现”当作本次状态：

# W13：Antigravity 原生执行边界

状态：1.2.11 专用 stream-json 协议与共享调度已有合成证据；实际安装未验证，原生工具边界未建立，派发关闭。当前 capability 明确 steer/cancel 不支持，不能承诺任意实时转向/即时取消。

## 下一次具体工作

1. 获准使用真实安装后核对 1.2.11 身份、headless 输入/输出 schema 和现用参数；不自动安装、升级 IDE 或写全局配置
2. 核对 --sandbox 的实际强制范围，逐条列出本机文件/终端/网络、MCP/skills 和自动允许策略的最终执行路径；实现或验证每条路径的拒绝边界，临时 HOME 和命令名不能替代证明
3. 真实两轮合成资料核查按已批准的 goal revision 归属候选；只使用该版本已核实的多轮方式，不编造 steer 接口；不将 EOF 等同已停止
4. 重做累计 usage100/160/160、新 session30、最终缺失的精确负控，已知190与未知分开；核对取消/断连后的自有进程清理与未知消耗

入口：packages/application/src/agent/hosts/{protocol,lifecycle,launch-plan,process-run,runtime-adapter}.ts。

现有合成复核：node node_modules/vitest/vitest.mjs run --config tests/agent-cycle/vitest.config.ts tests/agent-cycle/host-adapters.test.ts tests/agent-cycle/host-managed-lifecycle.test.ts tests/agent-cycle/host-managed-runtime.test.ts tests/agent-cycle/host-managed-process.test.ts

## 共同收口条件

只使用获准合成资料；模型试用须明确账号、接收方/留存、次数/预算和停止条件。保持现有 Run/TaskGrant/attempt/候选→Review 账本，不新增第二套研究真相。所有派发前重核 executable/config/launcher/Grant 身份；未知已发请求不重放，计量缺失保持 unknown。合法窄任务成功与越权负控必须同时通过，候选不自动正式采纳。

版本改变后重新探测，不从协议支持或测试桩结果外推真实工具边界；未达条件保持关闭。不能只把 launch-plan.ts 的 executionBoundary 改为 no_tools。
