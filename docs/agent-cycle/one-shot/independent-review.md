# 独立AI审查与已修问题

这是对其他实施者的生产源码/实际调用图进行的独立AI审查，不是人类安全审计，也不把审查者自己编写的离线评分器纳入“独立审查通过”声明。最终公共/原生/包门仍见 [verification-summary.json](verification-summary.json)。

## 已确认且复验关闭

| ID | 实际问题 | 最小修复 | 独立复验 |
|---|---|---|---|
| F-REV-01 | 自定义Python exit0且无输出，仍把承诺statistics.json的Run标completed | 明确批准expectedArtifacts，应用/Kernel核对实际文件闭包；退出码与成果完成分开 | 同一真实Linux Job现在failed/expected_output_missing；合法result.json正控仍完成 |
| F-REV-02/02b | 取消/失败/旧方向/坏结果时丢弃已观测usage；有部分known计数又把未知最终消耗标已知 | 先保留原attempt/session的安全计数，再判终态/候选；未知执行保留usageUnknown | 原cancelled累计320探针：known320、unknownRequests1、usageUnknown=true；不释放未知预算 |
| F-REV-03 | Pi终态stopReason:error/aborted被忽略，settled默认成功，能产生completed Run与普通候选 | 独立跟踪末轮assistant终态；settled不自动等于成功 | error/aborted/length/deferred分别失败/取消/失败/未知；真实Kernel/AgentRunService不再正常完成或产生候选 |
| F-REV-04 | Pi自动重试把失败半段文本与成功JSON拼接，丢失有效结果 | 每assistant尝试重置，并用最终公开文本替换；usage另行累计 | 有效重试产生候选与正确全文，两次已知计数保留 |
| F-REV-05 | 65条仅5.46KB的合法JSONL同一pipe chunk会被杀，分64+1却成功 | 有界批次drain/read；保留字节/帧/错误限制 | 真实自有合成子进程65帧成功；1000帧生成器可排空；坏JSON/UTF8/超限/半截EOF仍拒绝 |

这些问题影响结果、状态、消费或可用性；没有证据表明它们绕过用户canonical采纳权。没有用删除断言、弱化schema、跳过用例或伪造模型输出制造关闭。

## 独立正负证据

- 旧固定分析Grant不能派生任意代码权限，旧无Host Grant不能派生外部Host；真实生产direction变awaiting_user，claim/start拒绝，未调模型
- 在两次Linux隔离探测之间执行来源Forget，最终用户代码不启动，Run取消/forgotten，零候选
- 新自定义代码/结果进入真实Job，备份后Forget会清除受管运行/授权/attempt中的代码与输出副本，旧候选读取拒绝；旧备份拒绝privacy_history_mismatch；重开仍被遗忘
- schema032只追加版本门，保留026–031；普通恢复仍核对完整privacyHash与运行/消费/方向/分支账本，不能从旧备份回退消费或复活数据
- 独立定向回归：7文件36项；实际Linux隔离15项；Host协议/运行/进程6文件54项。它们分别绑定各自源码快照，不能加到公共总数或升级为真实Host/真实模型验收
- Host实际进程与无模型探测都要求Linux自有PID命名空间；不可用时拒绝。严格配置身份绑定launcher、参数和可执行文件；只结束自己拥有的树，不能按进程名批量kill

## 剩余审查边界

当前目标范围内没有尚未处理的已确认高影响权限/隐私绕过。这个结论只覆盖已检查的生产入口与列出的负控，不是全产品/所有OS/所有Host的安全保证。四个原生Host的工具边界尚未建立，保持关闭；真实账号/模型、Windows/macOS、人工科研价值和最终安装/发布仍未被此审查证明。

原始前后探针、源码SHA、机器日志、51项核心/分析和54项Host定向结果保存在独立本地验证证据集中；仓库只保存可复核摘要，不提交临时研究数据库、私有账号或原始研究材料。最终制品必须使这份摘要与最终源码/实际报告相对应。

## 后续集成发现与证据分层

- workflow_review 曾仅用行/part派生全局invocation，两个分析Run共用analysis-result行时真实生产API产生idempotency_conflict。RED保留；新命名包含runId/candidateId/selection，旧已链接选择不变；旧import-before-link仅按确切agent连接和完整旧envelope hash恢复。展开回归覆盖重复、重开、不同part、旧linked/unlinked/different-envelope与中断恢复；独立只读复核另有源码hash，不能冒称该复核新执行了测试
- 只读MCP继续兼容稳定live WAL：空/无WAL走immutable；非空WAL须存在正规WAL+SHM、前后DB/WAL身份与hash稳定。仅允许SHM操作协调元数据；不引入迁移/修复/checkpoint/研究写入，缺SHM或竞态拒绝。早期只读提案与回归失败保留；14项新回归、既有18项定向MCP、后来完整50项MCP分别记数
- writer lease只有storage_busy获取失败进行有界重试；11次获取/10次100ms等待，持有者仍锁定时拒绝。迁移回调、写入、模型派发不重放。真实进程竞争和持锁负控分别通过
- REL-01/02：实际新资源精确allowlist和feature schema源码digest核对补齐；原失败、合成ASAR敏感/额外成员负控保留。完整实际AppImage资源闭包另由独立字节校验取得
- REL-03：发货AppRun的6项策略测试使用模拟unshare/应用目标，真实安装态sandbox/security另跑；二者不混称同一个测试。普通FUSE缺库不隐藏，凭证库不可用不改成通过

完整公共门、实际安装器身份与各轮失败/修复来源见共同验证摘要。公共006虽1104项Vitest和14项node通过，仍因复制上游notice的README.ijg相对链接失败；仅编辑为精确上游地址后重新验收，未修改许可证条款。最终验证记录保留后续真正执行结果，不重命名原失败。

完整原生传递许可SBOM尚未建立，已知组件notices和MPL源码只是明确范围的补充；本审查不提供法律认证。所有未验收目标见 [逐目标工作单](remaining-work.md)。

## 最后精确验收补充

W25采用口径/时效及W26证据升级分类现在有10项真实离线正常/负控；W25-T03/T05有真实应用/合成ACP的2项精确边界测试；W27-T03有真实electron-builder收集/ASAR/extraResources的8项预期结果。它们分别关闭对应原规格，不认证真实Host执行、来源事实、通用secret扫描或签名来源。

public008在53d83a29不变源码完成1106项Vitest、14项评分node和10项审计node及全部静态门。精确53d制品7组安装态、24项desktop方法、6项模拟AppRun策略、2个PDF/DOCX候选解析分别记录；PDF/DOCX未正式采纳。普通FUSE同时缺库与设备，桌面Dock注册、真实加密凭证库、旧安装器升级和其他OS未验收。

精确53d核心两次构建字节一致，63个runtime文件与b69一致；不声称完整AppImage时间戳可复现。原生依赖完整SBOM和六兼容库的组合/重链接许可审查仍未关闭。新鲜内部53d源码ZIP无策略补丁安装/构建及32项选定测试通过；最终文档提交后的源码档案由最终交付manifest另验。
