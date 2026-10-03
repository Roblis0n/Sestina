> 2026-10-01 更新：本页保留2026-09-30交付/验收快照。当前新增 Agent 代码与033格式保护见 [代码接续记录](../AGENT-CODE-CONTINUATION-20261001.md)；真实 Host/平台验收没有自动升级。

# 当前源码与支持边界

本表只描述2026-09-30剩余主线的当前源码和已经取得的分层证据。本轮公共门与精确Linux安装态/包检查已取得分层结果，准确源码和制品身份见 [verification-summary.json](verification-summary.json)；其通过不关闭未验收目标。历史Windows945项与已发布 `v0.3.0-g10.6b5dd243` 不升级为本次源码证据。

## Host

| 精确产品 | 当前代码/协议 | 当前执行边界 | 已有证据 | 未通过验收 |
|---|---|---|---|---|
| ChatGPT desktop | 独立产品身份、最小上下文/候选交接 | 没有已验证的原生控制协议；handoff | 共同候选协议合成验证 | 桌面版本/原生start/steer/cancel/模型闭环；不能用Codex CLI代替 |
| Codex app | 独立身份、handoff | 不继承CLI控制能力 | 共同候选协议合成验证 | App本体控制协议与实际模型任务 |
| Codex CLI | 固定已核对版本的App Server解析、调度/Grant/候选入口 | 原生工具/文件边界未验证，模型派发保持关闭 | 当前已装0.159.0-alpha.7版本/help；专用合成协议/受管测试 | 能力边界实现、准确会话、真实Host调用与账号/留存 |
| Antigravity | 专用stream-json、累计usage、轮次/EOF语义 | 原生工具/文件边界未验证，派发关闭 | 版本协议合成测试 | 实际安装、headless权限必经性、真实两轮转向/模型验证 |
| 独立Pi CLI | 0.99.1 no-tools分支接到真实Run/attempt/候选路径；等待settled并核对末轮stopReason | 仅Linux通过PID命名空间探测且精确工具禁用配置成立才启动；不等同OS文件/网络沙箱 | 合成wire、真实自有合成进程、Kernel/预算/取消/恢复；未运行真实Pi模型 | 实际Pi安装/版本；符合隔离边界的用户授权认证方式；真实Host/模型闭环 |
| 内嵌Pi | 保留0.87.0窄循环和Sestina broker | 既有受管Provider/工具模式 | 既有实现和本次影响范围回归 | 不作为独立Pi、ChatGPT、Antigravity的现场证据 |
| Claude Code CLI | 2.1.285专用流/控制、权限拒绝、身份与调度入口 | 机器级策略/hook等未得到可靠约束，原生派发关闭 | 专用合成协议、拒绝路径、共同候选/预算链 | 工具禁用/PreToolUse/实际隔离全路径；真实CLI或SDK身份、账号、现场模型 |
| Grok Build | 1.0.44 ACP生命周期与文件/终端拒绝；与Grok API分开 | 原生工具边界未验证，派发关闭 | ACP/会话/取消/未来事件合成测试 | 实际Build进程、文件/终端边界、账号/平台/模型 |

详细来源和版本卡见 [host-capability-cards.json](host-capability-cards.json)。协议支持、源码分支存在和实际可安全执行是不同状态。四个关闭的原生分支仍有实现/集成缺口，不能只归因于缺少付费测试授权。

外部Host使用临时隔离HOME，既有账号资料不会自动复制；因此没有证明用户现有订阅可直接使用。Host内部请求、重试、tokens、网络接收方与留存不等同于Sestina逐请求控制。可严格约束的是Sestina交接次数、批准输入/候选字节、任务时限及自有本机进程；内部模型消耗保留未知，不能把12次/4096等字段冒充远端硬费用上限。

## 分析执行

| 能力 | 当前可依赖范围 | 限制 |
|---|---|---|
| 固定可信描述统计 | 既有计数、去重、缺失、均值/分组；来源/方法/输出身份保留 | 不是任意Python隔离 |
| export_only | 完整脚本、Notebook、输入引用和复现包；明确not_executed | 不生成未运行结果 |
| isolated_python | 实际Linux/x64、标准库、单进程；已验证namespace/seccomp、无HOME/proc/继承秘密、只读输入、禁网络/子进程、硬CPU/内存/文件/日志/时间界限 | 只写4个预分配输出槽；无任意依赖安装/GPU/多进程；不是通用Jupyter环境 |
| 已选Notebook | 只提取显式可见Python代码，批准其完整源/代码hash和必需输出；旧outputs/execution_count不作本次证据 | 隐藏代码拒绝；不是完整交互式Notebook kernel/魔法命令支持 |
| 正式采纳 | 所有产物仍为候选，经Review与真实用户决定 | exit0、数值、图表、hash均不成为科研正确性 |

当前独立Linux隔离15项、分析/Grant/迁移/隐私等36项定向回归已通过；这些是各自范围，不相加冒充公共门。输出缺失反例已修复：进程exit0仍可使Job失败，保留真实退出码并显示expected_output_missing。

## 平台、构建与发布

- 当前源码：Electron默认入口，基础Kernel schema25，最高项目feature schema32；026–031保留，追加032
- Linux/x64：单进程分析与Host自有PID命名空间有现场合成证据；精确AppImage提取运行的7组安装态检查通过，含24项desktop方法和JSON/CSV/Notebook候选→Review→重开、零Provider调用。普通FUSE启动缺libfuse.so.2且缺可访问/dev/fuse，不能标通过
- Windows/macOS：本次原生安装、锁/rename/fsync、凭证库、Host进程树及代码隔离未验收；Linux结果不能替代
- 当前本地制品：Sestina-0.3.0-g10.53d83a29-linux-x64.AppImage；精确sourceCommit、manifest、67资源闭包与SHA见验证摘要；旧Windows安装器不是本次制品
- 签名/notarization/可信生产更新：没有本次已验证生产配置，不承诺自动更新
- 公开发布：未授权，不执行push/Release；研究真实语义和人工价值同样未评估

同环境实际runtime曾报告credentialEncryptionAvailable=false、legacyCredentialMigration=false；这不是本次真实加密密钥库/旧凭证迁移通过。已知原生notices与MPL源码已按最终清单补充，完整Rust/Skia/libavif-AOM/mimalloc传递许可闭包仍未建立。

下一步只处理 [remaining-work.md](remaining-work.md) 中逐目标工作单，不扩展W28机会池。

遗留 `verify:platform linux x64` 已实际失败410，归档完整性通过不掩盖生命周期失败。目标分界及禁止“修复”方式见 [遗留platform门](legacy-platform-gate.md)。

## 逐目标未验收条件

| 目标 | 下一步工作单 |
|---|---|
| Codex CLI原生工具 | [精确版本/最终参数边界](followups/codex-cli.md) |
| Antigravity原生工具 | [sandbox实效/自身多轮语义](followups/antigravity.md) |
| Claude Code机器策略 | [自动allow、hooks和内置工具](followups/claude-code.md) |
| Grok Build原生工具 | [ACP之外的执行边界](followups/grok-build.md) |
| Pi实际CLI和账号 | [隔离认证供给与现场任务](followups/pi-cli.md) |
| ChatGPT desktop/Codex app | [产品本体接口，不能以CLI替代](followups/desktop-interfaces.md) |
| Windows/macOS分析 | [各自真实隔离后端](followups/analysis-nonlinux.md) |
| 真实模型与人工负担 | [授权、等条件比较、实际观察](followups/real-value.md) |
| Linux普通AppImage启动 | [FUSE实际路径](followups/linux-fuse.md) |
| Linux真实凭证库 | [加密后端与旧凭证迁移](followups/linux-keyring.md) |
| 其他桌面OS | [实际安装/权限/视觉](followups/desktop-other-platforms.md) |
| 真实旧安装器升级 | [旧→新/失败恢复/未知不重发](followups/installed-upgrade.md) |
| 原生再分发许可 | [精确二进制完整SBOM/源码义务](followups/native-sbom.md) |

- [Linux菜单/Dock](followups/linux-shell-integration.md)：OS注册未验收，包内与应用内图标已核对
- [AppImage兼容库](followups/compatibility-library-licenses.md)：六库来源匹配；组合分发/重链接仍需审查
