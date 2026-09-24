# 下一研发周期接续入口

本轮授权：2026-09-24 连续实施 S01/W03–W05、S02/W06–W07；必要 S00 接管并入开工。完成后交接 S03/W08/W09，不实施执行循环或 Host。

## 基线与适用契约

- 唯一产品工作树为本仓库。基线 `e6ac1ebc81ceb4c085491cc799895e538b28750f`，实施分支 `codex/agent-cycle-s01-s02`。接管时已有 records.ts/progressive-brief.test.ts 状态无内容差异；本轮只修改前者的必要契约，后者及未跟踪资料保留。
- Node 24.13.0，外层 pnpm 11.19.0，实际项目命令使用固定 pnpm 11.16.0；解析依赖在项目内锁定。接管时默认 Electron、Kernel schema 25；本轮首次材料接收按需升级26。Windows 预览及 G0–G13 是历史证据，其他平台/签名未验收，不作为本轮前置。
- 2026-09-22 计划包是本轮目标；本文件是当前实现和验证事实。沿用原计划包的 34 条需求映射，不复制或缩减 U01–U16/F1–F8/D1/N01–N09。
- ADR-001/004/006/008 的 App、Kernel、只读 MCP、隐私和用户权威边界适用。明确采用 ADR-003，新增且仅新增 `register_material`、`append_revision`；原六种语义不变。ADR-005 本轮只扩展材料必要存储，迁移从真实最新版本顺序分配。ADR-002 和执行/Host 契约留在 S03 及以后，未授权产品执行。
- 冻结历史契约保持原件；新接口和迁移以本轮生产类型及测试为准。旧 S00 禁止编码/单阶段停止和五份重复交接要求已被本轮用户指令覆盖。

## 定向参考

仅借鉴本地快照设计，没有复制上游代码或引入运行依赖：ZCode `permission-input-recheck.ts` 的最终参数重核用于 W03 发送前核验；`subagent.port.ts` 的任务/消息身份留给 S03 后。MiniMax `embedded-host.ts` 与 `pi-turn-runner` 的组合/注入边界、Pi `agent-loop.ts` 和 `types.ts` 的 streamFn/prepareRequest 留给 W09。不能把 MemoryStorage 当作磁盘持久化；不叠加两套循环、重试、会话库。

## 实施与验证

| 工作 | 当前状态 | 源码/验证入口 |
| --- | --- | --- |
| W03 Provider 绑定与并发 | 完成，验收通过 | application/provider-settings、openai-compatible-provider、Kernel manifest；tests/agent-cycle |
| W04 可信后果 | 完成，验收通过 | trusted-commands、desktop native-copy/main/preload |
| W05 草稿与错误恢复 | 完成，验收通过 | ProjectBriefPanel、KernelReviewPanel、desktop IPC |
| W06 材料与版本 | 完成，验收通过 | Kernel effects/application、research/store/storage、Research Room |
| W07 解析与来源 | 完成，验收通过 | 受管材料读取、不可变版本与 SourceRef |

S01、S02 本轮本地验收通过。生产入口的材料 v1→来源 Issue→v2→旧引用→关闭重开→遗忘清理已实现并验证。首次材料接收执行追加 migration026（历史25保持冻结），三份受管内容身份纳入备份/恢复/遗忘。新增 tests/agent-cycle 使用生产包入口，已接入公共检查。实际 Electron 从空项目通过 UI/API/Kernel 建立 v1、Issue、v2，重开后从旧 Issue 跳回 v1 原片段；最终公共总检查通过。

## 恢复入口

当前停点：S01、S02 已完成；实现提交为包含本入口完成状态的本地提交。下一阶段从 S03/W08「任务授权、工具边界、执行隔离」进入；先成立 W08 边界，再进入 W09「可替换 Agent 内核、Pi 嵌入」。本轮未实施这些阶段，未推送或发布。

## 本轮契约增补：agent-cycle/1（2026-09-24）

- Provider binding 2.0.0：完整规范化发送路径、模型、配置 generation、凭证非秘密 binding、token/timeout 限制共同组成快照；主评估与第二意见共用此契约。外发前在跨进程配置锁内重核，确认过期拒绝写出请求。SQLite 只作配置互斥租约，不保存研究状态或秘密；配置与密钥库各自发布，凭证 intent 先落盘，配置最后发布。旧凭证无接收方归属证明时保持未绑定，源文件保留。
- ADR-003：`register_material(candidateId, reason)` 原子创建 Artifact 和初始 Revision；`append_revision(candidateId, artifactId, expectedCurrentRevision, reason)` 原子追加不可变版本。两者都通过既有 Review、可信用户采纳、UnitOfWork 和 operation receipt；原六种 effect 语义不变。并发失败保留候选；同一 authorityCommandId 查询既有回执。
- 迁移 026 `026-managed-material-candidates`：首次接收材料时，在校验备份后添加候选表和迁移日志；021–025 原始结构与哈希保持冻结。存量25可读取，使用新增材料时升级26；不向旧 writer 开放。候选先校验、发布不可变字节，再登记数据库。原件、解析文本、片段索引分别以 digest/字节长度标识。
- ManagedMaterial / SourceRef 1.0.0：版本、原件/解析 digest、locator、availability、permissionVersion 共同绑定。文本位置为解码后的 UTF-16 code units，end exclusive；PDF filePage 与 printedPage 分开；DOCX paragraph/table/row；CSV/JSONL record/field。旧 Issue/Evidence 保持原 revision 和位置，新版仅提示可比较。
- 解析边界：32 MiB 文件、64 MiB DOCX 展开量、2 MiB 文本/索引、20,000 片段、500 PDF 页、15 秒、独立 worker 256 MiB 堆；无 OCR、宏、脚本执行或外链读取。缓存是项目目录内的候选/版本受管内容，读取仍核对权限和 digest。全空文本标为 unparsed；URL 仅 metadata_only。
- IPC 增量：Kernel `materials/material_source/intake_material/preview_forget_material/forget_material`；主进程 `pickMaterial/exportMaterial`。文件路径仅由原生选择器处理；renderer/Host 只持受管候选或版本标识。导出原件副本、解析文本、来源索引经重新鉴权；外部副本由用户管理。备份/恢复保存材料闭包，遗忘立即撤销读取；受管清理仅处理有记录且已校验的字节与备份，未知文件不清空。
- 缺少材料字节时，恢复先保全可验证的旧数据库与 Brief，再补齐备份字节。新保全清单只记录已核实的项目归属，按文件名、大小和 digest 纳入遗忘清理；历史不明归属清单和额外未知文件继续阻断清理并报告。
- W05：临时编辑版本、持久候选和正式采纳分开；保存捕获提交版本，在途编辑保持未保存。提交回包失败先按 authorityCommandId 查询回执；查询失败时禁用再次提交。IPC 只传白名单 code/reasons，不泄露异常正文、堆栈或本机路径。
- 新来源 Issue 的正文/标准在准备审议前属于临时输入；导航/关闭会保护这些内容，只提供当前确能执行的离开选项。材料候选与 Brief 的持久草稿仍可保存后离开。

原需求映射仍为计划包的34项，不复制整套清单。本轮适用增量：W03→U01/U13/F1/F3/F6；W04→U01/U14/F2；W05→U01/U14/U15/F5/F7；W06→U01/U12/F4；W07→F4。以上仅更新其 S01/S02 子范围，涉及后续阶段的同一需求不能整体标成完成；其余映射保留原状态。

## 本轮验证与启动

- `pnpm verify:public`：2026-09-24 最终运行通过；公共单元376、foundation396、本轮生产入口回归25，共797项，无失败；lint、类型、契约、文档、仓库形态、架构和历史检查通过。已修复 PDF worker 声明位置、Windows 配置读取/替换竞争、进程测试打包辅助名称冲突及参考源码扫描边界；先前失败运行不计为通过。该报告在提交前执行，sourceCommit 记录当时 HEAD 基线，不代表未提交实现缺席；本地提交保留已测内容。收尾的来源 Issue 导航保护、过期确认恢复文案和材料操作选项以受影响的 lint/类型、重建及真实 Electron 回归补充验证。
- `node scripts/build-desktop.mjs`：本地开发构建通过。`node scripts/verify-desktop-runtime.mjs`：Windows x64 / Electron 44.3.0 启动、SQLite 事务重开、Kernel 草稿重开、物理 ASAR 路径、原生凭证加密及旧凭证未自动重绑均通过。
- `node node_modules/vitest/vitest.mjs run --project desktop tests/desktop/provider-migration.test.ts tests/desktop/native-copy.test.ts tests/desktop/ipc.test.ts`：8项通过，包含实际隔离窗口取消/确认、伪造 IPC 拒绝和关闭重开。旧消息框测试已随新可信窗口接口更新。
- `node tests/agent-cycle/electron-journey.mjs`：最终构建通过完整流程：空项目、粘贴候选、可信取消再采纳v1、带来源 Issue、追加v2、旧版比较、关闭重开；两种材料 effect 在 Review 中显示正确操作类型。无 legacy fixture 或直接数据库预置。
- 随后 `node tests/agent-cycle/electron-states.mjs`：从同一演示项目打开旧 Issue 的 v1 引用；中英文、浅/深/高对比、1100/1440宽度、200%文本、减少动态效果偏好、键盘焦点、长正文和控制字符、CSV/PDF 原生文件选择入口、编码失败恢复、Brief 按钮编辑/在途编辑/刷新保护通过。未新增动效。选择器测试仅提供合成文件选择结果，后续处理走真实主进程；可信确认窗口未模拟。
- `node tests/agent-cycle/electron-recovery.mjs`：真实提交回包丢失与投影读取失败后按回执恢复，只新增一份正式材料；工作台旧投影与已保存 effect 不同时，可信窗口显示实际 B 正文，旧提交被拒绝并保留草稿。
- 原生观察工具未能可靠枚举 Electron 模态窗；实际验收使用 Playwright 的 Electron 进程控制及 BrowserWindow 实际帧捕获，并验证真实 sandbox/contextIsolation/nodeIntegration 设置，没有用普通网页替代隔离窗口。上述测试均使用本机合成材料与独立测试配置。
- 本地证据位于 `.tmp/agent-cycle/`，包括 `electron-journey.json`、`electron-states.json`、`electron-recovery.json`、实际窗口 PNG 和 `public/` 测试报告；不纳入产品仓库。参考目录扫描仅排除三个指定目录中的未跟踪文件，已跟踪参考文件及其他未跟踪产品源码仍检查；对应17项正负夹具纳入公共入口。
- 正常启动：在仓库执行 `pnpm start`（构建并启动一个 Electron App）。针对性回归：`node node_modules/vitest/vitest.mjs run --config tests/agent-cycle/vitest.config.ts`。不需要 Pi/Agent 执行栈。

解析限制、URL 未取得全文及外部导出副本由用户管理均为明确产品边界。三平台正式发布、签名验收和真实模型语义评价不属于本轮通过声明；原历史证据保持原状态。
