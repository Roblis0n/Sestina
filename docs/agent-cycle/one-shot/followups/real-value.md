# W26：真实模型结果与人工负担

状态：四类合成任务、独立 golden、等父预算设计和离线评分器已提供；真实模型语义与人工时间未执行。工程机制、独立 AI 源码审查和安装结果不证明科研价值。

## 真实模型执行条件

先批准精确 Host/Provider/模型版本、合成输入、账号、接收方/留存、工具范围、次数/总预算与停止方式。Host 自身内部请求/费用不透明时注明 unknown，不能把交接次数或 outputTokens 当远端硬费用保证。

按 researchbench/linux-continuation/PROTOCOL.md，single/team 使用相同源、模型、工具和父预算，协调与重试计入同一总账；从各自空项目启动，不向执行者提供 evaluator golden。记录实际代码树/锁/输入 digest、原始结果和证据 hash，逐任务报告错判、遗漏、来源、可用性与实际资源。

## 人工观察条件

取得用户对短操作观察的同意后，才记录其实际审核/修正时间；不根据 tokens、脚本墙钟、模型自评或 AI 推测“节省分钟”，不添加常驻遥测。未观察的时间字段保持 null。

可立即复核：node researchbench/linux-continuation/verify-offline.mjs；node researchbench/linux-continuation/evaluate.mjs --record researchbench/linux-continuation/record-template.json。后者必须继续输出 not_run/null，而非制造真实结果。

关闭条件：有独立核验、等条件对照和实际观察的逐项结果；允许结果不优于单 Agent，不概括全面优越。
