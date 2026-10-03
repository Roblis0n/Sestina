# W12：ChatGPT desktop / Codex app 本体接口

状态：两个独立产品身份保持 handoff；没有已验证原生控制协议。Codex CLI App Server、内嵌 Pi、截图或另一个桌面产品不能替代本体 start/steer/cancel 能力。

## 下一次具体工作

1. 用户指定实际桌面产品和安装版本后，查证其公开、受支持或明确实验的接入接口及许可范围；没有接口就记录不可用，不编造控制命令
2. 分别记录只读信息 R、候选提案 P、生命周期 L 的实际能力与限制；每项附版本、接口、现场命令/操作与结果
3. 可支持时沿用 ContextBundle/ProposalEnvelope、用户批准外发范围与独立 Host 身份。不得读取私人历史会话/凭证，不能以 UI 自动点击绕过缺失协议
4. 对不具备生命周期接口的产品保留可检查、最小范围手动候选交接；准确说明用户要完成的具体一步

入口：packages/application/src/agent/hosts/{protocol,registry}.ts、packages/application/src/agent/handoff-envelope.ts、apps/research-room/client/src/components/product/AgentHostPanel.tsx。

复核：node node_modules/vitest/vitest.mjs run --config tests/agent-cycle/vitest.config.ts tests/agent-cycle/host-adapters.test.ts tests/agent-cycle/task-handoff.test.ts

关闭条件：目标桌面本体逐项现场证据；若接口确实不可用，结论是明确受限 handoff，不能改写为全功能已接通。
