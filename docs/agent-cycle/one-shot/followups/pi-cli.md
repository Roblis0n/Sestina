# 2026-10-01 代码更新

Linux 受限执行、临时凭证供给、来源/请求模型/配置身份绑定及生产派发已接线；最终回归收口见 [代码接续记录](../../AGENT-CODE-CONTINUATION-20261001.md)。不要重复重建这些模块。接续验证仍需目标 Host/版本、明确账号/材料/预算授权，以及实际协议正负控；不自动安装、提取订阅令牌或调用模型。Antigravity 代理配方仍为实验性，Windows/macOS 安全执行后端未包含在本次 Linux 实现中。

以下保留原工作单历史，不将原时点的“代码未实现”当作本次状态：

# W14：实际 Pi CLI 与隔离认证

状态：0.99.1 的 no-tools 分支已接入真实 Run/attempt/候选链，Linux 自有合成进程已测；实际 Pi CLI 和模型未运行。内嵌 Pi0.87.0 是另一身份。每 Run 全新 HOME 不会继承用户订阅，当前没有已建立并获准的隔离认证供给流程。

## 下一次具体工作

1. 在获准环境发现实际 Pi0.99.1，核对 executable/入口脚本 digest、help/schema 与现有 --mode rpc、无工具/扩展/上下文配置；不猜最新命令、不自动安装或升级
2. 先确定 Pi 当前支持的独立隔离配置认证方式，说明账号/接收方/留存和每 Run 生命周期。实现显式供给/清理并与 Grant 身份绑定；不得复制用户旧 HOME、会话、订阅 token 或绕过持久访问授权
3. 验证全新 profile 下合法授权模型任务可运行，恶意扩展/默认云 fallback 不加载，未批准接收方不发送；PID 命名空间不声明为文件/网络沙箱
4. 真实核对 agent_end 与 agent_settled、末轮 stopReason、重试文本替换、转向/abort 语义、无取消确认、迟到 usage、确切 session；取消只终止自有树
5. Source-A 合成候选经 Review 与用户 Receipt，重开无自动重发。未获模型授权前只执行无模型探测和合成回归

入口：packages/application/src/agent/hosts/{connection,registry,launch-plan,process-run,process-isolation,lifecycle,runtime-adapter}.ts。

复核：node node_modules/vitest/vitest.mjs run --config tests/agent-cycle/vitest.config.ts tests/agent-cycle/host-adapters.test.ts tests/agent-cycle/host-managed-lifecycle.test.ts tests/agent-cycle/host-managed-process.test.ts tests/agent-cycle/host-managed-runtime.test.ts

关闭条件同时包括真实 CLI 身份、认证供给、安全边界、获准真实模型结果；任何一项缺失继续部分验收。
