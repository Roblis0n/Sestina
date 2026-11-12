<!-- baseline-freeze-20261112-current-start -->
# 2026-11-12 格式 52–58 基线冻结与公共门复核：当前唯一接续入口

**格式 52–58 已冻结为两个本地提交，交接中的 13 项持久失败均已由失败转为通过。第 3 次公共门在 Agent-cycle 结束时有 1 项夹具失败，修复后该用例定向通过。整套公共门尚无全绿记录。**

- **提交与原件保护。** `49127ba4` 集成格式 52–58 与 OLS 复现，覆盖 200 个文件。它的直接后继是本节所在的测试与验证记录提交，合并了当时的 `19edad17` 与门后的夹具修复和文档。公共门实际在 `19edad17baed96a89002ede4aba8bd1f415cc8b5` 上执行。最高项目格式为 58。受保护的 `tests/post-0.2/foundation/progressive-brief.test.ts` 相对原基点 `a8c5f4e6` 无差异，SHA-256 为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`。18 个第三方根条目通过本地 `.git/info/exclude` 保留，调试夹具副本留在证据目录的 `removed-tests/`。基线 Git bundle 可验证，101 份未跟踪快照的长度与 SHA-256 均与清单一致。
- **13 项既有修复。** `recovery/windows-host-format` 6 项，`recovery/designs-format`、`recovery/claim-format`、`recovery/agent-migration`、`recovery/recovery-boundaries` 各 1 项，`run-process` 2 项，`workflow-output-budget` 1 项。恢复夹具按格式 58 核验当前上限并保留历史迁移断言。进程测试将 `@napi-rs/canvas` 外置于 esbuild 测试 worker，实际验证了跨进程争用和中断恢复。预算夹具将 128 条映射缩为 24 条，使规范化结果超过测试授权额且低于单候选 2 MiB 上限，保留原预算和全部断言。证据目录 `.tmp/agent-cycle/baseline-20261112/` 中，`red-all.log` 记录 13 项失败，`fixes/all-13.green.log` 记录 7 文件 29 项通过。
- **公共门原始结果。** 第 1 次在 public-unit 因 Vitest/tinypool 的 `ERR_IPC_CHANNEL_CLOSED` 中止。第 2 次因用户暂停在 Agent-cycle 中段终止。第 3 次完整到达终止标记，生产 lint、14 项类型检查、61 文件 458 项公共单元测试、W26 离线合同及评分、W25/W26 和当前采用记录审计、G0 冻结合约均通过。Agent-cycle 为 193 文件通过、1 文件失败，938 项通过、1 项失败、0 跳过，退出码 1。后续来源与夹具校验、foundation 等阶段未运行。证据目录中的 `public-gate.final.log` SHA-256 为 `82acdbb237cf6f383b2b7b9586c4e2c302f1e0142477ba712170cf647c129194`。
- **与 2026-10-31 基线逐用例比较。** 旧 40 项用例失败均未在失败明细中重现，37 项在本次日志中以原名逐项通过，2 项格式迁移测试更名后逐项通过，另 1 项保留原名且所在文件 6 项全过。旧 7 项套件初始化错误均未重现，6 个套件通过，第 7 个套件进入测试后暴露了旧夹具。原始记录新增 1 项用例失败、0 项套件失败，无同名失败诊断变化。`public-gate-comparison.json` SHA-256 为 `e63702ae294bfa77a8398bd639563011dae2b1d554549c1a8575491e82cda171`。
- **唯一新增失败及修复。** 原始分类 A 环境 0、B 测试夹具 1、C 产品缺陷 0、D 未知 0。`windows-pi-manuscript.test.ts` 的用例在上次基线因 Host 初始化失败而跳过，本次执行到 `KernelManuscripts.create` 时因夹具把已采纳的证据矩阵直接作为综述正文，返回 `literature_prose_required`。夹具现经真实 Kernel、ToolBroker 和 Review 创建并采纳带原文引用的综述正文。使用实际受管 Windows Pi 的来源读取、候选保存、重开及交接断言全部保留，定向 1 文件 1 项通过。修复后无已知残余用例失败，原始公共门仍记录新增 1 项。`windows-pi-manuscript.green.log` SHA-256 为 `19dd4485cfc37c022f17b29505591b65632f15130fb30058c1824ec05450c6e2`。
- **收尾。** 公共门与定向复验采样确认的 454 个进程身份均已退出，两次复查均无本次监听端口。证据见 `cleanup/attempt3-final-process-verification.json`。本次提交范围为本地基线、测试夹具和验证记录。
- **下一入口。** 后续如需为修复后的提交取得整套公共门结果，从仓库根目录执行 `node scripts/run-public-shared-gates.mjs`。本节记录本轮基线及后续验证起点。

<!-- baseline-freeze-20261112-current-end -->

---

<!-- opinion-author-basis-current-start -->
# 2026-10-31 W06 独立作者修改关联与手写回复句级依据：历史记录

**A→B 本地作者路径、实际文件交付和直接相关界面验收通过；整体公共门未通过。** 原位接续 HEAD `a8c5f4e6` 的格式57完整混合工作树，最高项目格式现为58。既有 OLS、共同样本、复现、书目、作者矩阵和作者证据稿件保留；受保护的 `tests/post-0.2/foundation/progressive-brief.test.ts` 未改、未暂存，SHA-256 仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`。这是 20261009 执行包 W06 及必要 W02／W05、A02 的局部增量，不代表整个 W06 或发行验收完成。

- **作者关联**：从现有意见选择同一稿件的正式基线与后继、确切作者文字变化或格式57引用变化，经预览填写理由保存；也可从当前正式稿中明确选择已有摘录作解释依据。`OpinionAuthorAssociation` 独立于旧专用修订的 `changes/editId`，无模型 Run、不再改稿或生成稿件版本。Kernel 核验项目、稿件、采纳回执、正式版本祖先链、确切文本和引用；同一事实可关联多个意见，未选事实不自动归属。引用增加／移除、替换／重绑与文字变化分别记录；正文未变时不会构造文字编辑。稳定 blockId 跨章节移动后改文／替换引用也有真实采纳反例；仅移动相同引用不会冒充新增文献。
- **句级依据**：现有回复框直接捕获 UTF-16 `[start,end)`，可一句多依据、一依据多位置；重复句按实际位置区分。新 Kernel preview/save 操作重读回复、意见归属和已关联事实，普通草稿保存仍拒绝伪造 bindings。保存请求含不可变输入摘要、事务提交 guard 和幂等检查；同一事实不重复追加，改理由保留历史并只影响对应绑定。文本修改只保留可证明位置／内容未变的绑定；不可辨别的重复句删除或意见重映射退入历史，可重新框选复核或明确保留历史依据。历史事实不冒充当前内容，局部绑定与 Review 采纳都不证明整条回复或科学解释。
- **选择性状态**：独立投影当前适用、历史保留、关系需复核、来源不可访问／损坏，以及来源有新版。矩阵只比较所选行与摘录身份，来源、意见、稿件或绑定变化不改写其他回复和历史。明确复核只处理选定绑定，语义未证实继续保留。通用来源变化提示按当前真实失效原因重算，已关闭的位置／版本问题不因旧界面提示被保存而永久过期。来源查看按确切矩阵行与原文版本重读，重读前清空旧显示；遗忘仍按现有整份派生候选的隐私闭包阻断，不提供从受管旧回复／稿件／备份恢复内容的旁路。此前已导出的外部副本仍由用户管理。
- **交付与兼容**：沿用意见矩阵、手写回复 Review、稿件与返修交接。新作者回复正文保留可读的意见、处置、回复和待核说明；详细作者事实、原文定位、矩阵／书目身份、理由、句级范围和采纳版本保留在现有 `返修来源与版本索引.json`。新事实投影不带整份矩阵、未选段落或书目 `rawFields`；交付状态也比较当前所选作者关系／句级绑定，正式旧回复保持其历史内容。旧模型回复、Results、复现、结构化定点修订路径保留。作者来源目前进入模型回复入口会明确返回 `opinion_author_basis_local_only`，不丢弃或扩大外发范围。本轮没有真实外部模型调用。补齐此前实际不存在的“不适用”作者处置，其他处置保持。
- **格式58**：追加兼容门 `058-opinion-author-basis`，无新表、不重写57及此前数据；研究领域、应用接口／DTO、恢复白名单和相邻迁移断言同步。57→58、56／55→当前、同版备份恢复和遗忘后旧备份拒绝已有定向证据。覆盖构建前保存的真实格式57 main 为 `.tmp/agent-cycle/opinion-author-basis-20261031/format57-main.cjs`，SHA `a1c9915470b8f1fb465a779e0689f592869eceebe557e267033d1b135adf156b`；真实旧57 main 在 Electron44.3.0 中打开隔离58副本，实际 IPC 返回 `future_schema`；原件与副本数据库 SHA 均保持 `c9de1656623780b812b85c7ed3c791395b18c7216b78d76895882bdc1848d5ae`，最终 main 未改变。独立 profile／临时入口已清理，证据为 `old-writer-58-report.json`。说明见 [格式58](../migrations/SCHEMA-058-OPINION-AUTHOR-BASIS.md)。
- **真实项目与实物**：`.tmp/agent-cycle/opinion-author-basis-20261031/合成返修项目-含未选意见` 已完成既有正式稿／五项意见 → 作者独立改文与仅补引用 → Review → 只关联所选事实 → 手写回复及精确句级依据 → 保存重开 → 正式矩阵／四条回复 Review → 实际导出。四条作者关联为两项意见关联同一文字变化、一项仅新增引用、一项既有摘要摘录；五处绑定含重复句 `[0,8)`／`[8,16)` 和同一句两项依据。解释而不改、暂缓及第五条未选意见没有被自动标完成。最终可读回复另经 Review 采纳，旧回复材料／回执保留。
- **最终交付位置（已生成）**：上述根下 `交付样例/2be9c813-1793434438795/` 的 `返修交接包.zip`、`返修稿件.md/.docx/.pdf`、`正式逐条回复.md`、所选意见矩阵及来源索引。ZIP 九项文件中七份对应实物与单独文件逐字节一致，索引 bytes／digest 一致，只含四项所选意见、四条作者关联和五处绑定，未选第五项和未选原文缺席。ZIP SHA `a48e26a65b505157650b45e95c1167f6c8da3cc5aead360f78a4b2899c5e5ffa`；DOCX `4d1ef62c0005b4790d33a17939f79043f36462fc1ee8023841af895b6a829b62`；PDF `6f4a64619471b245576e4f151942ddd2dd52485914359f930c23460ea11ee39c`。标准 DOCX 渲染因无 soffice 失败后，独立 Word 只读渲染并逐页看10页；应用 PDF 逐页看9页。最终 DOCX 与已检查版字节相同，最终 PDF 新渲染九页逐像素一致。见本轮根的 `文档与交接实物核验.json`。
- **当前构建与有效定向验证**：`apps/desktop/dist/启动Sestina.cmd`，main SHA `2be9c8135490ccd4fd6dbae99b26a38fa42896a12e9565ccf98a613459fc98be`、renderer index SHA `fd63823d690d9b355d960e2743013da031abe5c4d7b77fdfc240ce6e4b83ea83`。`readable-author-reply-green.json` 三文件八项通过，含新作者绑定／真实 Review／交付、旧意见六项及旧返修交付；其他新关联、跨章节、隐私、格式与客户端39项等直接验证也通过，不把重叠批次累计虚增。最新相关 lint／类型及架构边界通过。真实选择性副本已验证仅改第二句保留第一绑定、其他回复不变、复核历史绑定、来源新版与明确历史保留、遗忘后旧回复／稿件／原文重开拒绝；最终构建以 `selective-review-report-最终.json` 重验通过；另 `delivery-current-status-report.json` 证实只改一项关联理由时，原正式交付仅对应意见提示需复核，旧回执和其他意见保持。
- **公共门实际结果**：执行一次实际 `pnpm verify:public`。生产 lint、14项类型、61文件458项公共单元及 W26／G0 通过；Agent-cycle **29文件失败／165通过，40项失败／855通过／44跳过**，后续公共门未执行。对照格式57原始 JSON，39个失败的文件、完整名称和规范化首条诊断一致；唯一新增为迭代期间新回复正文暴露关联ID，随后先失败／修复后的同名用例及三文件八项定向验证通过，最终构建也重新 Review 采纳可读回复并实际交付，不能将修复后证据改写为原门全绿。上轮6个失败本次通过；另7个 suite-level `host_version_unsupported` 的文件与诊断和上轮相同。跨章节测试在门启动后新增，未被当次发现，只计入已有定向验证。原始日志／结果为 `public-gate.log`、`public-gate/agent-cycle.json`，逐用例比较及门后证据为 `public-gate-comparison.json`。首次 pnpm11 启动在进入公共门前触发默认预安装并尝试联网，输出缓存复用523、下载0，但依赖目录被触碰；该确切链已停止，日志 `public-gate-preflight-auto-install.log` 保留。实际门仅为本进程关闭 `pnpm_config_verify_deps_before_run`，不改全局；未反复运行公共门或扩成历史整改。缺失 Electron dist/path.txt 已仅用仓库既有44.3.0运行时恢复，不含旧 app.asar，不改发行原件。采样19个确切公共门进程身份均已退出且无监听，重用为其他进程的PID未干预，见 `public-gate-cleanup.json`。
- **最终界面与启动**：最终 main `2be9c813…`／renderer `fd63823d…` 的关联事实、句级依据、返修预览三处完成中英×浅／深／高对比×1100／1440×100%／200%文字共72组合，Tab／Shift-Tab返回、长内容及页面横溢出检查通过。返修预览的两个新增作者事实／句级区域另按同24组合补拍并逐组查看48张截图，不将其重复累计为新的72维度；接触图和EN高对比1100／200%原图都实际查看，根复核也直接看了新区域原图。早期失败是验收脚本语言／定位器与受限桌面启动问题，保留原记录，不称产品失败。见 `author-appearance-report.json`、`delivery-appearance-detail-report.json`。默认 Electron 包路径在44.3.0中实际开窗，当前 appPath／main身份正确，见 `default-start-report.json`。
- **收尾与保护**：本轮 Electron、Word、测试及公共门的明确启动身份均核对退出，记录端口无监听；五个临时profile与隔离运行时副本已删除，脚本改指已恢复且实测的项目默认运行时。默认运行时及发行原件exe SHA均为 `1f8faf43c6407fe75e2109f34256b4619a76f681b47791a0580c7e486cb43f61`。最终构建、合成项目、实物、旧57 main和必要失败证据保留。根汇总检查363个已记录PID，原任务身份均已退出；13个PID已被其他名称或清理后新建进程复用，未干预。CIM命令行读取受限，依据各启动记录、不同进程名和实际创建时间排除复用，不把共享／未知工具进程当泄漏；见 `cleanup-verification.json`、`root-final-process-verification.json`、`public-gate-cleanup.json`。本轮合成原样本库仍为 `c9de1656623780b812b85c7ed3c791395b18c7216b78d76895882bdc1848d5ae`；上轮作者稿原库仍为 `96504d53066f39d7825fcbb58dda8540804012ebecbe40bbd1980cafaa232b93`，两者无WAL。受保护测试SHA不变、未暂存，HEAD仍 `a8c5f4e6`，混合工作树未提交。
- **本轮完成边界**：范围内本地作者流程和必要实物已完成，未启动后台续做任务。真实外部模型、作者来源的模型回复组合、多平台验收、安装器及发布不在本次完成声明内；模型回复组合目前明确阻止，后续公共门仍因上述原始失败而未执行。不推送、不发布、不投稿或发送给他人，不将本局部增量称为整个W06完成。

<!-- opinion-author-basis-current-end -->

---

<!-- manuscript-author-evidence-current-start -->
# 2026-10-30 W02／W05 作者正文与作者证据关系：历史记录

**A→B 本地用户路径、实际文件交付及直接相关定向验收通过；整体公共门未通过。** 原位接续 HEAD `a8c5f4e6` 的格式56完整混合工作树，未 reset、clean、切换旧 HEAD 副本或丢弃既有 OLS、共同样本、复现、文献清单与作者矩阵成果。本节为2026-10-30历史证据；当前执行入口见文件顶部。本轮只实施 20261009 执行包 W02／W05 的稿件作者段落增量，不是 20260922 另一套 W02，不宣称整个工作流、发行或多平台验收完成。

- **新用户路径**：打开／新建现有稿件 → 合适章节新增或编辑本地作者文字块并保存 → “从作者矩阵选择证据／更新关系” → 明确选择已采纳矩阵版本、行、逐条摘录、所列确切书目关系与采用理由 → 差异预览 → 保存绑定 → 重开 → 原有 Review 正式采纳 → Markdown／DOCX／PDF／本地交接。后续可选新矩阵版本，并勾选确切旧关系，只替换所选段落中的所选引用。未选段落、同段未选引用、作者文字与历史版本保留。
- **权威与来源合同**：新增 Kernel `manuscript_author_evidence_choices/preview/save`，普通保存仍禁止注入来源与引文权威。Renderer 仅消费类型化投影；引用分别保存显式 `referenceId` 与确切原文 `sourceRef/locator`，附作者矩阵 artifact／revision／采纳回执、行ID／内容哈希、摘录 key、材料关联、提供范围及两类理由。`local_author` 不生成 Run、工具读取回执或虚构 `modelText`。矩阵仍不能直接当作综述正文创建来源。
- **真实性与研究判断**：原文按真实版本／片段内 UTF-16 `[start,end)` 重读逐字符核验，只携带明确所选摘录，不扩大到片段其他文字。作者转述、综合解释、假设、证据缺口与原文摘录分开。引文位置真实、书目已绑定或 Review 采纳不证明作者解释；绑定后整段仍为 `unverified`／作者主张或假设。实质改文保留引用并标 `needs_review`，部分复核不能解除未选引用的待核状态。材料提供、解析、作者确认与模型读取仍分开，摘要级材料不升级为全文访问。
- **书目与兼容**：同材料两条目使用不同确切书目身份，同条目正文／附录可共用参考项但每处定位与范围独立保存；同 DOI 不静默合并。旧引用缺少显式字段时保留旧材料身份和编号含义，Kernel 另投影逐引文参考项映射，避免界面猜测旧编号。缺失元数据保持缺失，不联网补齐。实际修复了旧稿件书目校验把原始导入量误当去重后条目数上限的问题，重复导入与同 DOI 两版本的先失败回归现通过。
- **保存与更新**：沿用单一稿件候选、事务、请求幂等、父版本、Review 与 Receipt；提交 guard 重核最新稿件与确切来源，旧预览不能覆盖新草稿，相同并发请求复用同一结果。按矩阵／行／摘录完整身份选择替换，不用模糊文本迁移引用；上游修改不改写论证。原有模型综述入稿和旧稿编辑仍沿原路径；本轮绑定面向纯本地作者文字块，不转换保留模型／结构化历史依赖的块，不新增独立综述管理、跨矩阵合并流程或富文本系统。
- **失效边界**：来源查看可回到确切材料版本和片段，并查看作者归纳、已选摘录、书目及限制。新矩阵、来源／关系需复核、不可访问分别可见。遗忘后当前隐私依赖闭包会阻断相关整份旧稿与交接预览，不从旧草稿、备份或历史导出重获权限；未扩建逐行恢复系统。真实副本中遗忘正文后，两版稿件读取和两版交接预览均以 `material_unavailable` 原因拒绝，Run 0。最终界面修复了错误不随语言切换及目录读取失败误报“尚无稿件”的问题，失败保持未知／不可用。
- **格式57**：追加纯前向兼容门 `057-manuscript-author-evidence`，无新表，不改写56及此前材料、作者矩阵事件或稿件。56→57迁移、邻接恢复，以及57绑定后实际备份／同版恢复／遗忘后旧备份拒绝通过。真实格式56 main（SHA `478e6adcd6a575d8ef4c1e43cba853475c8be5d8d1010d260e6f10580f7458fa`）在真实 Electron 44.3.0 中打开57副本，返回 `future_schema`，原项目和副本哈希均保持。说明见 [格式57](../migrations/SCHEMA-057-MANUSCRIPT-AUTHOR-EVIDENCE.md)，实测 `old-writer-57-evidence.json`；不把合同模拟当真实执行。
- **真实连续流程**：正式合成项目为 `.tmp/agent-cycle/manuscript-author-evidence-20261030/final-journey/合成作者正文项目`。两段作者文字、4条矩阵行、5处引文、3条确切书目关系（跨两个书目版本，含同 DOI corrected／preprint）、摘要／正文／附录均实际操作。首次采纳后，追加上游矩阵修订，只重绑第二段的一处关系；第一段和第二段未选摘要引用、两段文字及历史稿保持。最新稿件 `rman_4WD12Q5DFDKS34AMYZ8FFMWSR4`／draft `md_a489a02ae37b14be804f887240dcecbf`，artifact `rart_1QQ27SX0KST1NXG4WPW4JEE080`／revision `rrev_2TAQPNQM6X492SDVBJ7JA3A7ZT`／receipt `rrcp_4JDBQRXVKNKCKYKH1GRE9JJ1ND`。原作者矩阵合成项目数据库仍为 `0042e6bf7807d63976b1f87ed68752a07a142ba3c7038920149cd7609c21c2cb`。
- **最终实物**：只以 `final-journey/交付样例/最终构建-选择更新后.md/.docx/.pdf/.zip` 及同名前缀来源索引为最终交付；此前首次／第二次导出保留为历史证据。ZIP 内文档和索引与单独文件逐字节一致，含两份明确选中的 BibTeX 子集共3条已引条目，不含未选条目、未选原文或整份矩阵。最终 DOCX SHA `cbcf72a59e1f0289c9f6b2590d06e826eb46fe163dcca0c8e162fd7d555016ae`，ZIP SHA `f14cb8d7903cf4d13c61b0a403bf79aa8e07663e89edc8df13e157f2b1764968`。Windows 无 soffice，按技能诊断后用独立 Word 只读实例打开两版 DOCX 并渲染各10页；两版应用PDF各8页，逐页核对正文、`[1][1][2]`／`[3][1]`、书目、摘录定位和范围。最终DOCX与已检查文件字节相同，最终PDF八页光栅逐页一致；UTF-8正文完整性复核通过。取消保存明确未写入。见 `final-journey/最终交付与渲染校验.json`、`word-render/逐页核验记录.json`、`root-delivery-verification.json`。
- **交接与回流**：稿件校验、编号、Markdown、DOCX／PDF、标准书目子集和交接索引都使用同一显式身份；每处引用独立保留原文定位和范围。交接只投影所用矩阵行的作者归纳与已选引用。外部改文回流保留来源并标待复核；DOCX 生成的来源说明被修改时列为未映射内容，不作为作者正文或新权威。外部解析器1.0.9保留旧snapshot读取与原有稿件回流兼容。
- **构建与界面**：最终 `apps/desktop/dist`，入口 `apps/desktop/dist/启动Sestina.cmd`。main SHA `a1c9915470b8f1fb465a779e0689f592869eceebe557e267033d1b135adf156b`，renderer index SHA `ae81d987a8f64787c854b20f126974e6f1aeb193182062dec12f8269cc23f0e8`；交付文件由相同 main 生成。来源／选择／差异三态完成中英×三主题×1100／1440×100%／200%共72组合及Tab／Shift-Tab，对应renderer `c57fd573...`；之后错误／目录分支修复分别以代表性长内容、确切材料导航、中英错误切换、成功空／非空和不可用目录复验，不声称72组合全在最后构建重跑。界面证据另在 `.tmp/agent-cycle/author-manuscript-20261030/` 的 `appearance-final-v2`、`appearance-final-i18n`、`catalog-final`、`forgotten-final-build`；早期失败与相邻构建记录保留。项目原缺失的 Electron dist/path.txt 仅用本机既有44.3.0运行时补齐，默认路径实际开窗通过，未全局安装或制作安装器。
- **定向验证**：最后集中9文件14项通过，含受控保存、并发幂等、过期预览、选择更新、重复导入、精确书目身份、交接及绑定后恢复／遗忘。旧稿件核心12项、旧外部回流18项、新导出／外部格式25项、客户端编号／DTO12项等直接回归通过；批次有重叠，不累计虚增总数。最终相关lint、client／core／application及测试类型检查、架构边界通过。原始失败、修复后JSON与证据路径均保留。
- **公共门实际结果**：执行一次 `pnpm verify:public`，仅该命令进程关闭pnpm11默认自动安装，复用既有依赖。生产lint、14项类型、公共unit458项及W26／G0前置通过；Agent-cycle **33文件失败／155通过，45项失败／843通过／44跳过**，在此停止，后续公共门未执行。较上轮40个失败断言：39个同名且规范化诊断一致，原作者矩阵失败消失，新增6个失败。新增中的3个作者反例和2个外部解析器版本反例已修复／同步版本并由保存的定向JSON逐用例复验通过；另1个团队checkpoint超时单项复核14.23秒通过，不改写门内超时、不宣称时序问题已根治。另7个相同 suite-level `host_version_unsupported` 单列。原始门在后续局部修正前／迭代期间执行；保留失败，不冒充最终全绿，也未扩成Windows／旧40或44断言／原生.node打包历史整改。见 `public-gate.log`、`public-gate/agent-cycle.json`、`public-baseline-comparison.json`、`external-version-recheck.json`、`team-timeout-recheck.json`。
- **收尾与保护**：最后根审计核对102个已记录进程身份，无原任务进程，16个调试端口无监听；桌面、Word、测试会话已退出，专用profile和无用诊断空目录已清理且未重生，过渡Electron副本经文件占用检查后移除，保留最终构建、合成项目、真实交付和必要失败证据。未触碰重用PID的pythonw／REA node／node_repl／conhost或共享MCP。根审计见 `root-cleanup-verification.json`；界面专用清理见另根的 `cleanup-verification.json`。受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，未修改、未暂存。HEAD仍为 `a8c5f4e6`，混合工作树未提交，未推送、发布、投稿或调用真实外部模型。包管理器早期尝试联网补运行时均受限失败，之后只用本地已有运行时；应用监测无外链／fetch，不称全局抓包。

<!-- manuscript-author-evidence-current-end -->

---

<!-- author-matrix-current-start -->
# 2026-10-30 W02 本地作者证据矩阵：历史记录

**本轮 A→B 功能、Windows built Research Room 连续流程及实物导出定向验收通过；整体未通过验收：公共门仍有失败，后续门未执行。** 从 HEAD `a8c5f4e6` 的格式55完整未提交工作树接续，未切换、清理或覆盖已有 OLS、双模型、共同样本、复现、清单与稿件成果。最高项目格式现为56。本轮仅为 W02 文献证据整理的局部增量，不宣称整个 W02、真实模型质量、发行或多平台验收完成。

- 新用户路径：项目文献清单 → 已保存矩阵准备中的“作者整理证据” → 打开确切材料／片段 → 选择原文并明确本行书目归属 → 新增多条作者证据行 → 保存／重开作者草稿 → 原有 Review 正式采纳 → 修改选定行并再次 Review，追加到同一矩阵 → 选择正式版本与证据行，实际保存 Markdown／结构化记录 → “用此作者矩阵准备综述” → 选择证据行并预览原有综述输入。建立作者矩阵、查看、保存、采纳、导出及输入预览不创建模型 Run 或发出模型请求。
- 来源合同独立为 `local_author`／`authorMatrix`，绑定确切准备、研究问题、整理目标、筛选规则和决定、书目条目及材料关系；不填占位 Run、不生成模型输出或工具读取记录。历史 `.literature` 模型矩阵保留其原 Run、候选、原始归纳和读取证据校验。业务仍由 Kernel 执行，Renderer 使用类型化投影，新的读取／草稿／Review／导出入口通过既有应用接口。
- 摘录严格绑定 artifact／revision／fragment 和片段内 UTF-16 `[start,end)`，Kernel 重读并逐字符核对，不模糊匹配或寻找第一个同名段落。一篇文献可有多行；正文、附录分开保留来源。同材料关联多条书目时由作者明确选择，且保持材料部分与提供完整性。字段有已填写、未报告、不适用、待补充状态；摘录、作者归纳、笔记与项目解释分别保留，引文对应字段可核查。准确摘录不证明作者解释成立，解释的未验证状态不能被一条真实引文解除。
- 作者追加事件和材料候选共用事务、请求幂等和版本保护。候选保存中断时事件／候选一起回滚，相同并发请求复用同一草稿，换内容重用请求被拒；新草稿出现后，旧 Review／预览不能覆盖。正式采纳与草稿明确分开；后续只改选定行，未改行、笔记及旧版本保持。来源／书目关系／准备问题或目标变化时旧绑定保留、对应行需复核；只有作者明确选取新关系和新原文才能重新绑定该行，不迁移其他行。
- 提供范围、解析范围、作者确认范围与模型实际读取分开。矩阵保留准备的全部条目分母、材料关系、缺材料／缺全文情况，另列证据行数。只有摘要的材料保持摘要级范围；元数据缺材料条目不生成研究发现。所有冻结准备材料与书目均进入草稿的隐私依赖，未摘录材料也不能在遗忘后从通用候选接口恢复。损坏／遗忘导致依赖该来源的整份旧草稿不可访问；已明确移除该来源并重新绑定的独立新版本仍可用，随后遗忘其当前来源也会阻断。此次没有实现对一份失效草稿逐行脱敏后继续编辑的恢复机制。
- 既有“矩阵 → 选行 → 综述输入”识别真实作者来源，保留所选行的作者内容、字段状态、确切引文、书目绑定、筛选决定和必要范围说明。仅授权所选引文的精确字符范围，外发预览、`read_source`、统计和派发都按同一范围裁剪；同片段两处选文之间的正文不能被读取。缺少精确范围证明的整片段 Memory 不进入受限任务，作者综述拒绝附加其他 Memory／约束／设计或复现上下文。正常后续任务仍需明确 Outbound Context 与任务授权；只读和预览不执行模型。离线 ToolBroker／受控传输的兼容测试仅是工程合同验证。
- 新建稿件的文献来源选择只提供综述正文，Kernel 拒绝将作者矩阵或旧模型证据矩阵直接当作综述入稿；作者矩阵也不作为通用原始材料绕入。历史矩阵、综述及已存稿件保持可读。直接受影响的旧稿件回归夹具已补齐真实矩阵 → 受控综述 → Review 路径，保留原有引用更新与伪造反例断言，未放松边界。
- 格式56新增独立 `research_author_matrix_events`，格式55规则、决定、关联、准备和研究材料原样保留。55→56迁移、同作者历史备份恢复、拒绝旧备份覆盖后续草稿及遗忘后禁止恢复通过。格式55 writer 的 future-schema preflight 合同通过；另用保存的真实格式54桌面 main 在真实 Electron 中打开56副本，返回 `future_schema`，原库和副本摘要均保持。没有保存可运行的55桌面 main，因此不称已实测真实55 writer。见 [格式56说明](../migrations/SCHEMA-056-AUTHOR-EVIDENCE-MATRIX.md)、`old-writer-format54-evidence.json` 及定向恢复测试。
- 正式合成项目：`.tmp/agent-cycle/author-matrix-20261030/final-journey/合成作者证据矩阵项目`。从0作者事件、17条既有清单事件的准备开始，真实选择摘要、正文两处重复文字及附录，明确同一正文的另一书目归属，形成4行；保存重开、两次 Review 采纳、只修改第3行、两行实际导出和仅摘要行的综述预览均通过。正式 artifact 为 `rart_13J0WH7J39ZPW08FM40822PG49`，v2 revision `rrev_6VNQYYKHF95FZA64WWWSYWC3F0`／receipt `rrcp_7X2V834TQ41TN54T42SKS3YAWX`；v1摘要 `b2c3b53bee14a9645e81c1e0e44bcb17a1763027f083f236b722e065f5de8ac5` 保持。分母4、证据行4、缺口2、Run 0、模型读取0；不足以支撑“所有人都有效”的摘要引文在正式矩阵和下游预览中仍明确未验证。
- 有效实物仅取该 `final-journey/交付样例/35a3c82c-1793343713146/` 的 `作者文献证据矩阵.md` 与 `.json`，分别为5777／16504字节，SHA-256为 `f9bfd9bcfbb93d6c66edb6919fa1ac0c53a2536a52a1ede205e888342c4b5eb0`／`33553c2a6f4e4eb4ae8bd3df8888321f489c833b1e88147e7878de3eb4c2590d`。离线直接核对正式 v2 blob 与所选两行完全一致、真实回执和旧版本保持，两格式均未包含未选行或全文。取消保存明确未写入；早期 Buffer 摘要导致的导出失败已由先失败应用测试、修复与真实导出复验关闭，失败证据保留。
- 最终构建在 `apps/desktop/dist`，入口 `apps/desktop/dist/启动Sestina.cmd`，main SHA-256 `478e6adcd6a575d8ef4c1e43cba853475c8be5d8d1010d260e6f10580f7458fa`，renderer index `3f08ac0852f38336331c778f68205b05c707d97e912e62db714a9a14a3c8dbed`。作者矩阵、长行和综述预览完成中英×三主题×1100／1440宽×100%／200%共72组合及 Tab前进返回；系统原生键盘在原文框选区与UI `[0,35)` 一致。最终局部修复后复验中英文成功提示、提供范围／缺口、来源过期／遗忘状态及正式样例 v1／v2重开；原72组合归档在 `final-journey/report.json` 的 `previousBuilds`，不冒充全72组合均在最后一次文案构建重跑。Renderer外链监测0、main fetch监测0，不称全局抓包。
- 来源变化另在两个独立副本通过真实 UI 核对：Review追加正文新版后3行需复核、1行当前，原引文不变，采纳与综述被阻断；真实遗忘并重开后，作者面板自动展开并以中英文说明不可访问，旧／新草稿读取被 `material_unavailable` 拒绝。修复了安全错误允许码缺失、Renderer遗漏安全原因以及错误藏在折叠面板中的问题；未绕过隐私访问。正式样例数据库摘要保持 `0042e6bf7807d63976b1f87ed68752a07a142ba3c7038920149cd7609c21c2cb`。证据为 `source-stale-journey/report.json`、`source-change-journey/report.json`；先前失败单独保留。
- 验证：作者来源／精确范围／离线综述／56迁移的集中定向5文件7项通过，另作者恢复、旧模型文献流程、55相邻迁移和稿件／OLS／复现直接恢复回归通过；稿件核心12项通过。最后错误边界2文件6项、客户端DTO2文件8项通过，修改后相关 lint、client／core／application及测试类型检查与架构边界通过。各批存在重叠，不累计成虚增总数。
- 已执行 `pnpm verify:public`（仅本命令进程关闭 pnpm11 默认自动安装，复用既有依赖，不改仓库配置）：生产lint、14项类型检查、公共unit 458项及W26／G0前置通过；Agent-cycle **29文件失败／154通过，40项失败／838通过／44跳过**，在该门停止，后续步骤未执行。与上一轮原始JSON逐用例／诊断比较，28个失败文件属相同既有 Windows环境、旧40／44断言、恢复或原生`.node`打包问题；唯一新增门内失败是迭代期间作者草稿遗漏未摘录材料的遗忘依赖，该问题随后修复，当前定向及真实遗忘验证通过，不改写公共门失败。原日志、JSON和对照在 `public.log`、`public/agent-cycle.json`、`public-baseline-comparison.json`。当前无公共门最终全绿证据，不把定向通过作为公共门通过。
- 全部证据相对目录为 `.tmp/agent-cycle/author-matrix-20261030/`。保留最终构建、正式合成项目、来源变化／遗忘副本、真实导出及必要失败证据；最终核对150个已记录桌面进程身份均无匹配存活，30个记录过的调试端口无监听，专用 profile 和空输出目录已清理且未重启，未操作共享 MCP 或用户进程。见 `source-state-cleanup.json`、`process-cleanup-verification.json`、`final-cleanup-recheck.json`、`file-cleanup-verification.json`；主代理另以原生进程清单按本轮命令复核，`root-process-cleanup-verification.json` 的剩余项为空。受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA-256仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，未修改、未暂存；HEAD仍为 `a8c5f4e6`，未提交、推送、发布、制作安装器或调用真实模型。

<!-- author-matrix-current-end -->

---

<!-- literature-register-current-start -->
# 2026-10-30 W02／ST-022／ST-024 文献条目进入研究流程：历史记录

**本轮 A→B 功能、Windows built Research Room 连续流程、最终导出与重开定向验收通过；整体未通过验收：公共门仍有失败，原始结果和后续定向修正如下。** 从 HEAD `a8c5f4e6` 的完整未提交工作树接续，既有单模型 OLS、双模型、共同样本、复现、图形及稿件／意见成果保持。最高项目格式现为55。本轮只是 W02／ST-022／ST-024 的局部增量，不宣称系统综述、完整检索平台、整个 W02 或多平台验收完成。

- 用户路径：研究任务 → 科研工作流中的书目导入／已保存 Crossref 查询选择 → 原有材料 Review 采纳 → 项目文献清单 → 人工筛选／材料关联 → 保存矩阵准备 → 接续已有文献证据矩阵面板。清单、筛选规则及版本、决定与撤回、关联与撤销、矩阵准备均在项目数据库中持久保存；不伪造 Agent 输出或已执行 Run，不改稿件内 bibliographyBinding。保存、读取、重开、筛选、关联和导出不发查询或模型请求。
- 书目复用原 BibTeX／RIS／CSL JSON 导入、冲突与导出，保持原记录、导入批次、确切采纳版本、entryId 和内容摘要。5000条／2MiB 导入边界保持，清单按批显示总数、未处理和本批；相同确切记录复用身份并保留各来源，相同 DOI／题名／引用键仅提示关系。旧版本和变更条目不自动继承纳入；同一书目新采纳版本明确包含完全未变条目后，可继续使用旧决定及其原绑定，实质变化仍待处理或待复核。
- 已完成 Crossref 查询提供可读选择、转换预览和沿原 Review 采纳的书目候选。冻结合法查询意图、来源身份、查询内容／时间、响应摘要、总／已返／未返范围、确切结果项和转换记录；只转换实际字段，CSL 必需的合成引用键及类型映射明确记录。重复点击、选择顺序差异和重开重复选择复用同一候选；不同查询关系仍保留。更正／撤回线索只作线索。内部请求及转换证明由保留命名空间约束，不作为普通材料采纳。
- 本地作者决定与 Run 材料级筛选明确区分。规则、纳入／排除／待定／撤回和材料关联使用原生可信确认、确切预览、追加历史、请求幂等及事务内修订保护。规则变化使旧决定需要重新确认；非元数据依据另冻结确切材料关联。材料部分（摘要／正文／附录／其他）、该部分提供完整性（完整／节选／未知）、解析状态／缺口及阅读记录分别表达。关联不声称已阅读；仍可用但过期的关联显示待复核，真正失效才显示不可用。
- 保存的矩阵准备冻结所选纳入条目、决定与规则版本、真实材料版本和提供范围、完整条目关系及缺材料分母。同材料多条关联只形成一次输入，多材料同条目分别保留。正文节选进入 excerpt，未知范围保持 unknown；元数据条目留在缺口中，不充当全文证据。准备可重开，接续时重新核验；后续 Run 创建及派发沿已有授权流程再次核对准备身份、摘要、材料与范围，点击接续不会执行模型。
- 来源失效反例已修复：遗忘查询后相关清单仍保留而标不可用，其他来源和查询可用；单个 pending 来源损坏不使整个材料列表崩溃，失效候选及原因单独投影。真实隐私遗忘沿既有依赖链级联 forgotten，不把其误算为 pending。独立副本缺一个查询 blob 时，材料界面明确列出缺失的查询及内部证明；原项目不动，移出的副本字节保留。依据是先失败测试、后端定向检查及真实 UI 反例，不以隐藏条目制造成功。
- 格式55新增独立作者事件表，严格校验项目、连续序号、输入／载荷摘要及事件间关系；不改写格式54台账。54→55、带作者记录的相同历史备份恢复、拒绝旧备份覆盖后续作者历史及旧 writer 拒绝已验证。实际既有 OLS 项目副本的411条 Agent记录、8条Run、7项授权和7个 OLS 结果身份／摘要保持，原库摘要不变；保存的实际格式54桌面 main 对55副本返回 future_schema，数据库摘要保持。见 [格式55迁移说明](../migrations/SCHEMA-055-LITERATURE-REGISTER.md) 及 `.tmp/agent-cycle/literature-register-55/real-54-migration-check.json`、`real-54-writer-escalated-check.json`。
- 实际合成项目 `.tmp/agent-cycle/literature-register-20261030-diagnostic4/合成文献清单研究项目` 完成导入、书目采纳、逐条纳入／排除、确认摘要／正文／附录关联、书目增量与相关项复核、矩阵准备／预填、导出和退出重开。独立只读复核为总分母6条、未处理／待复核2条；矩阵3个材料版本、3条关系、2项缺口（未提供材料／未提供全文），0个Run。见 `final-input-identity.json` 和该项目同层 `report.json`；passed／reopened 为 true，旧失败保留在 previousFailures。只有元数据、只有摘要、有正文、同名不同版本、重复记录及排除项均在真实样例中。
- 查询分支另用明确标注“受控离线 Crossref 夹具，非联网查询”的合法保存记录：总5／返回3／未返回2，含同 DOI 两版本和缺字段；真实选择→预览→重复→Review采纳→清单3条→重开复用同一候选。最终构建重开仍为3条、未处理3，renderer 外部请求及 main fetch 监测均0；不称真实联网检索或全局抓包。另有长题名／长作者夹具、真实遗忘及副本缺 blob 反例，证据在 `.tmp/agent-cycle/literature-register-query-ui-20261030/` 的 `offline-query-ui-evidence.json`、`query-source-loss-reopen-evidence.json`、`missing-query-blob-ui-evidence.json`、`final-build7-reopen-evidence.json`。
- 最终构建7在 `apps/desktop/dist`，入口 `apps/desktop/dist/启动Sestina.cmd`；main SHA-256 `7b298c6852dee83152b8916af222c73ea6e96a54ec519233c70c316550558ce7`。清单、条目长理由、书目和矩阵准备完成中英×三主题×1100／1440宽×100%／200%共96组合；实际查询结果／转换长内容另有24组合、48张状态图，键盘选择／预览、焦点与页面无横向溢出通过。当前源码只做必要可读性和可访问名称修正，不重验无关统计／稿件 UI。默认受限进程启动失败记录保留，正常桌面权限下 Chromium sandbox 保持启用并通过；未修改系统设置。缺失的项目 Electron 44.3.0 运行文件由既有本机安装产物恢复并核对摘要，最终标准运行路径已验证；网络下载尝试均失败，无项目材料外发。
- 有效导出只取 `.tmp/agent-cycle/literature-register-20261030-diagnostic4/交付样例/2dcb89a3-1793333693260/` 中 `所选书目.bib`、`文献筛选与材料关联.md` 和 `.json`。独立核对4条明确选中项（含1条排除项）、书目可重解析、三文件摘要／长度、原始材料正文未复制，见 `final-export-integrity.json`。旧父目录曾受驱动保存路径竞态影响，保留作失败证据，不是有效交付。取消保存已实测为未写入，不误报保存成功。
- 验证：书目／查询／清单／既有文献流程／格式定向10文件37项通过；最后来源失效及直接材料行为7文件14项通过；公共门新增失败涉及的元数据来源及三个兼容文件均已修正、定向通过（`gate-related-final.log` 4文件10项，`manuscript-format-green.log` 1项）。客户端相关10项、最终受影响 lint、client／application／desktop／core／tests 类型检查、架构边界通过。公共门原始第二轮：生产 lint、14项类型、public-unit61文件458项及W26/G0前置通过；Agent-cycle32文件失败／145通过，43项失败／828通过／44跳过，在此停止，后续门未执行。运行中发现并修正的4个新失败文件随后均定向通过，不改写这次门结果；其余28个失败文件在此前日志中已有失败，包含 Windows LPAC profile创建、原生运行时、budget、旧格式40／44及恢复边界，未扩为历史清理。完整原日志、JSON、逐文件基线比对保留于 `.tmp/agent-cycle/literature-register-55/public-2.log`、`public-2/agent-cycle.json`、`public-baseline-comparison.json`。当前公共门没有最终全绿证据，不能把定向通过当作公共门通过。
- 清理依据确切启动句柄、原生创建时间和父子关系；最终复核92条进程身份记录，无存活本轮进程或专用 profile 进程，未停止共享 MCP／用户应用，见 `process-cleanup-final.json`。已删除重复隔离运行时、关闭的本轮 browser profiles 和弃用探针，保留标准项目运行时、最终构建、合成项目、缺 blob 隔离字节及全部必要验收证据，见 `file-cleanup-final.json`。受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA-256仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，未修改、未暂存。HEAD仍为 `a8c5f4e6`，未reset／clean／丢弃工作树，未推送、发布、制作安装器、调用真实外部模型或新增检索服务。

<!-- literature-register-current-end -->

---
<!-- ols-reproduction-current-start -->
# 2026-10-29 W04／ST-029 单模型 OLS 原文复现比较与返修交付：历史记录

**本轮 A→B 实现、Windows built Research Room 连续流程及最终 Word／PDF／ZIP 定向验收通过；整体未通过验收：公共门仍有失败，具体结果如下。** 从 HEAD `a8c5f4e6` 的完整未提交工作树接续，保留既有单模型 OLS、多列准备、双模型、共同样本、图形及稿件／意见成果。最高项目格式现为 54。本轮仅完成 W04／ST-029 的单模型 OLS＋HC3 复现比较增量，不宣称整个 W04、通用方法包、真实论文复现、科研有效性或多平台验收完成。

- A：新增独立 `ols-reproduction/1.0.0` 严格合同，描述统计 `1.0.0` 与 Welch `1.1.0` 保持原含义。冻结论文材料确切版本、原文 UTF-16 定位、原句、表及模型列、因变量、完整自变量／控制项、定义和单位、截距、权重、样本声明、缺失处理与推断条件。未知保留未知；本机仍仅使用已有 OLS＋HC3、原量纲、显式截距、无权重和完整案例，不新增估计、标准化或 scale／offset 换算。八个自变量加截距的七项指标及三项模型指标共 66 项有失败测试，OLS 专属上限为 128；旧合同仍为 64。
- 每项目标精确绑定 term 与指标，支持有效 n、R²、调整 R²、截距／各变量的系数、标准误、t、自由度、双侧 p、95% 区间端点；执行后绑定真实 modelId、Run、输入和产物。双模型入口必须明确选择确切已采纳表版本中的左列或右列，并重读该列真实来源。标签、左右位置、同名变量、展示顺序及“最新结果”均不代替身份。普通与共同样本分别保留完整准备承诺；共同路径保留 agreement、origins、side，候选代码带冻结样本规则，真实代码身份取执行清单。旧无 origins 的开发协议仍只读。
- 数值比较 `numericJudgment` 与模型／变量／单位／论文样本／推断条件分开保存。协方差不同不取消 OLS 点估计的数值比较；SE、t、p、区间按各自所需条件核对 HC3、参考分布、自由度、单双侧及置信水平。精确值、舍入显示、p 阈值、未知精度和区间端点开闭保持区分；概率下溢保留有限 log10 值与状态，不作为 p=0。未纳入、不可估计、表示不可用、未执行、失败、取消、执行未知及缺资料分别显示。论文样本对应始终未证明，两个本地模型使用相同记录不构成论文侧样本证明。
- B：OLS 专属可读报告 `ols-readable/2` 使用中英说明和纵向双列表，展示完整模型、普通／共同来源、逐项数值、规则、条件与未完成原因；结构化比较另行保留。实物检查发现早期 `ols-readable/1` 的 JSON／枚举不够可读，已通过新报告版本、Review、明确的意见依据与同稿选择更新修正，未静默改写旧报告。旧 1 版、旧描述统计／Welch 报告及其原请求重试继续保持原渲染、字节与身份。
- 已采纳报告的具体目标沿现有意见依据冻结报告／合同／目标／比较摘要、modelId、term、指标、真实来源及采纳回执。规则、完整论文模型条件、独立模型原文段或所选来源变化提示相关意见复核；未选意见与历史报告保留。报告或正式回复采纳不关闭意见。同稿更新只替换明确选择的报告块，作者 keep／replace 与待校准机制保留；表格后来换列不会将旧报告重新绑定到新 Run。默认 OLS 清单为 `ols-report-export/1`，保留原比较摘要与执行清单、产物元数据，不复制运行观察的产物正文；原始输入、准备快照和完整记录集合不默认交付。
- 来源失效、损坏表隔离、错误模型／term／Run／列、缺少选列及冒充事前均有定向证据。普通和格式 53 共同结果只读复核见 `.tmp/agent-cycle/ols-reproduction-54/ols-existing-boundary.json`、`ols-source-loss.json`、`ols-list-resilience-after.json`。共同候选代码摘要 `5e6d46e0…` 与实际 analysisPlan 相等，并不同于普通脚本 `2e341547…`。实际界面发现共同来源重复深核阻碍意见 Review，已限定在既有同步 MaterialVerificationScope 内复用确切来源／准备／草稿证明；不跨 await、用户操作或恢复复用，失败不缓存，完整 Run／job／identity／scope 进入键。伪造输入、下一操作篡改和恢复后重验通过，证据 `ols-scoped-verification-green.json`。完整相同意见矩阵准备独立基准约 3.13 秒；最终实际新矩阵提交至 Review 约 4.2 秒、含采纳约 6.7 秒，未降低核验要求。
- 格式 54 是兼容门，不新增表、不重写格式 53 台账。53→54、旧 OLS／Welch／稿件兼容、备份恢复及旧 writer 拒绝有定向证据；原格式 53 共同样本项目副本升级前后原库及 Run 台账摘要保持，四个指定实际 Run 与准备仍可核验。保存的实际格式 53 桌面构建读取 54 副本返回 `future_schema`，数据库摘要不变。见 [SCHEMA-054](../migrations/SCHEMA-054-OLS-REPRODUCTION.md) 及 `.tmp/agent-cycle/ols-reproduction-54/real-53-common-migration.json`、`old-writer-check.json`。旧发行／平台签名验收不因此变为通过。
- 实际合成项目 `.tmp/agent-cycle/ols-reproduction-20261029/合成OLS复现研究项目` 完成确切表右列后验合同→两变量项、有效 n、普通 SE／HC3 不符反例及缺资料五目标→真实比较→报告 Review 采纳→两条意见具体依据→修改一项规则后复核→同稿选择更新→正式矩阵和回复→返修导出→退出重开。所选共同 Run `run_fdd7b35f-34a3-4cc5-b37b-a3d88f4232fe`、modelId `olsmodel_4323b25cafef65ded3bb2caba66bc235`，确切表 `rart_6DAQCAVGVPRWT7MRTZPAKJ2ZGS@rrev_7C65HH0QHAS0MJSVD8KR3A3M92` 的右列。最终报告 `mat_8a8ae696304c9621b88315afc6075ff6`，稿件始终为 `rman_66K6874Z2HQ8F53GXFXKGVXE6T`，双模型表和未选正文逐块保持。普通事前路径先冻结无 Run 合同，再创建、原生批准并实际执行 `run_61bfee52-61cc-44bf-a549-7e65f36e0298`，modelId `olsmodel_8733fb750c30720cb1a4046a4a26916d`；既有六次实际 Run 未重跑。另有独立真实事前回归检查点，后续规则、缓存和导出复测均复用该结果，见 `.tmp/agent-cycle/ols-reproduction-delivery-checkpoint/delivery-readable-v2-final.log`。
- 最终构建为 `apps/desktop/dist`，入口 `apps/desktop/dist/启动Sestina.cmd`；驱动 `tests/agent-cycle/electron-ols-reproduction.mjs`。最终构建11退出0，既有 chunk／CJS import.meta 告警保留。四个新增／受影响区完成中英×三主题×1100／1440宽×100%／200%共96组合；最终指标标签本地化后另查24组合，键盘、长内容、无页面级横向溢出及200%表格左右横滚实拍通过。最终重开核验原稿、三份历史／新版报告及七个实际分析来源身份。事实在 `.tmp/agent-cycle/ols-reproduction-20261029/report.json`，`passed`／`reopened` 为 true；早期权限限制、驱动定位与可读性失败记录保留，不冒充产品通过证据。
- 最终交付在上述目录 `交付样例/最终可读OLS论文结果复现说明.md`、`最终可读OLS目标与比较清单.json`、`最终研究稿件.md`、`最终可读OLS返修稿件.docx`／`.pdf`、`最终可读OLS完整返修交付包.zip`，并有正式回复和意见矩阵。产品 PDF 17 页、Word16 独立只读渲染21页逐页目视通过，9张原生表（双模型19×4，报告8张双列表），原DOCX摘要不变。ZIP13项CRC、11项索引摘要／长度及独立DOCX／PDF／Markdown等字节一致通过，默认无原始输入或完整样本。DOCX SHA-256 `117269194530f077b73fc94cde928182b6a34c4cc6e3ffb1efdf7b965221b193`，PDF `09fc998f5c543b64854ac345cd6bf31844787a1d7e416c5b8f85d379535f1817`，ZIP `d314233ff045d6bcdbae3e67f7b556d86d7109bf2d8d13f19ef03a719b1d996d`。证据 `checked-final-export-integrity.json`、`word-qa-20261029/readable-final-qa.json`；旧不可读版保留在 `旧版可读性检查`。
- 公共门实际记录：首次生产 lint 的本轮新增字段衔接问题已修；第二次同一公共门脚本生产 lint、14项类型检查、public-unit 61文件／458项、W26及G0等前置通过，Agent-cycle 30文件失败／141文件通过，42项失败／817项通过／44项跳过，门在此停止，后续未由该门执行。新相关失败是旧模型原文变更实现1项、旧空列表 API 预期2项，当前源码均定向通过；事前整链在门内因 `windows_profile_create_-2147024894` 未执行，不能用独立经授权真实执行和检查点整链通过替代该门。其余失败文件见此前日志，包含旧格式40／44、budget_exhausted、canvas loader、SQLite恢复及不同原生运行时原因，不混称一个问题。原日志 `.tmp/agent-cycle/ols-reproduction-public-2.log` 保留。当前 OLS 合同／报告／旧报告／意见／同稿、真实执行／缓存／隐私／交付、格式迁移及UI定向检查通过；最后变更的生产文件 lint、core／client／tests 类型检查通过。独立架构、公开仓库、目录结构及114项文档链接通过；历史路径审计的既有失败保持，未重写历史或称为全绿。
- 清理按本轮确切启动句柄、命令行、创建时间、父子关系与端口执行；记录的88个桌面PID已无对应本轮Electron／Node／Python，复用PID未误杀，Word及helper退出，调试端口释放。最终对桌面和测试日志中的267个记录PID检查，未发现活跃的确切任务命令；被复用的MCP、浏览器及命令运行器身份保留，见 `.tmp/agent-cycle/ols-reproduction-20261029/process-cleanup-final.json`。仅删除确认弃用的本轮合成临时副本、诊断脚本和专用profile，保留合成项目、最终构建、产物与必要证据，不清理共享MCP或其他任务。受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA-256 始终为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，未修改、未暂存；HEAD仍为`a8c5f4e6`，未重置、清理已有工作树、推送或发布。没有真实外部模型调用、新隔离后端、安装器或多平台验收。

<!-- ols-reproduction-current-end -->

---
<!-- ols-comparison-current-start -->
# 2026-10-29 W03／A04 双模型比较、共同样本执行与同稿交付：历史记录

**本轮 A→B Windows 本机功能、真实计算及最终 Word／PDF／ZIP 定向验收通过；整体未通过验收：公共门仍有失败，独立后续检查结果见下。** 基线是 HEAD `a8c5f4e6` 的完整未提交工作树；格式 52 的单模型 OLS 增量、受保护测试及其他已有／未跟踪材料保持。最高格式现为 53。本轮只扩展 W03／A04 的有界双 OLS＋HC3 比较，不宣称通用方法包、整个研究工作流或多平台验收完成。

- A：研究者明确选择有序两项已核验真实结果或待执行配置并命名；保存、读取、预览和导出不执行。Kernel 从已核验的受管准备快照取真正使用的来源记录位置集合，先核对确切输入版本、解析身份及模型条件，再区分相同、不同或无法证明的样本关系；相同 n、主体字符串和不同快照摘要均不作为证明。完整性失败明确拒绝，不降级成未知。默认界面只呈现计数和来源说明。新配对中的 configuration 仅接受未授权、执行轮次为0且无 attempt 的 draft；已完成但无核验结果、失败或运行中的项明确标明状态并禁选。该首次选择边界不改变已冻结原配置后来执行后的历史核验。
- 共同样本承诺 `2.0.0` 冻结输入、两份方法／变量／单位、各自缺失规则、原记录及交集摘要，还以有序 `origins` 绑定确切原 Run、完整 analysis 配置、输入／范围身份；真实结果另绑定来源引用、modelId 和输出。创建、授权、派发与读取重新核验。两次受管标准库 Python 估计分别在计算前应用同一冻结交集，使用各自自变量；原缺失、共同规则新增排除和最终样本分别保留。两边独立授权和进度，失败／取消可明确选择未完成项继续，成功或来源待核验的项不会自动重跑。重开后可显式恢复冻结配置；旧无 origins 的早期开发协议保持只读及原身份，不能据其新建重试。
- B：沿既有 Results／Review 增加 `ols-model-comparison/1.0.0`，每个单元绑定模型、term、指标、Run 和输出；只有来源、含义与单位对应才配行。分别显示未纳入、不可估计、保留对数概率的概率下溢、数值表示不可用及可用值。正式并列表含系数、HC3 SE、95% 区间、双侧 p、n、R²、调整 R²、两份完整设定和样本说明。无外部模型的本地文字经用户 Review 采纳；只换一列会重核整表映射及样本声明，另一列和作者原文保留，受影响解释按原机制待校准。不自动选模、排名或推断系数差显著、因果、机制及稳健性。
- 格式 53 是兼容门，不新增表或重写历史；合同见 [SCHEMA-053](../migrations/SCHEMA-053-OLS-COMPARISON.md)。格式 52→53、备份／恢复、旧 writer 拒绝和原格式 52 OLS 项目身份保留均有定向证据；真实旧构建读取升级副本返回 `future_schema`，数据库摘要保持。证据 `.tmp/agent-cycle/ols-comparison-53-preservation/report.json`。旧单模型、旧 v1 准备及历史结果继续读取。
- 实际 built 合成项目 `.tmp/agent-cycle/ols-comparison-20261029/合成双模型研究项目` 完成明确选择→发现样本差异→共同样本确认→逐项批准和实际执行→正式并列表→Review 入稿→同稿单列更新→四种导出→退出重开。原基础模型 n=39、控制模型 n=38，交集38；新增共同排除分别1／0。保留最初两次原模型、两次早期共同样本及最终两次精确 origins 共同样本，共六次真实 Run；成功项未因恢复或切换界面重跑。最终共同组为 `run_fd44d831-d5e4-49ad-9f2f-427c41ab9a58`／`run_fdd7b35f-34a3-4cc5-b37b-a3d88f4232fe`。`report.json` 为 passed／reopened／finalRecoveryChecked／finalTableChecked，Renderer 错误及应用外部请求为0。
- 独立参考 `independent-reference.json` 使用 statsmodels 0.14.5／NumPy 2.3.5／SciPy 1.16.3，显式截距、`cov_type="HC3", use_t=True`，在原39／38和共同38的确切子集上核对系数、协方差、SE、t、p、区间与拟合统计；最大相对误差约1.09e-12。`reference-reuse.json` 只读核验最终新共同组的实际输入、完整方法、代码、准备快照和统计产物与已核验组逐字节一致，两边实际记录集合相同；因此复用有效独立参考，未重复整套数值审计。证据不保存原始记录清单。
- 最终新增及受影响界面实查覆盖中英、浅／深／高对比、1100／1440宽度、100%／200%文本及键盘。准备、并列表和单列更新各24组合；精确 origins 恢复另24组合，列宽修正后再检查24组合及实际 ArrowRight 表内横滚；最终39／38并列表另做24组合，检查200%右列。最终复查日志 `.tmp/agent-cycle/ols-comparison-electron-final-boundary.log`。长变量名、冻结条件、已完成阻止重复创建及原 Run／modelId／输出说明可读，无整页横向溢出。表格在窄窗口保持列宽并可键盘横滚。
- 同一稿件 `rman_3M89DYY8R4XAR3Y5W97YHKNQ9Y` 先采纳38／38共同样本表；明确仅将左列换回原基础 Run 后，显示39／38、共同38、左独有1、右独有0。右列仍是最终共同控制模型的确切输出，其他稿件块和作者文字按选择保留，相关解释标记待校准。原表、旧稿件和六次执行均留存。原始稿件更新 DTO 曾包含显式 undefined，已修正为省略不适用的 presentation 字段；独立最终真实三次分析联测直接校验原对象无 undefined 且通过严格 decoder、同稿更新与 ZIP 来源。最后草稿选择边界落盘后，再以最终代码运行同一真实三次分析联测通过，原对象严格 DTO、配置后来执行后的历史核验、同稿更新及导出仍通过，日志 `.tmp/agent-cycle/ols-comparison-integration-final-boundary.log`；未用早期联测冒充最后改动后的证据。
- 最终文件在上述合成目录 `交付样例/最终确切来源双模型稿件.md／docx／pdf／zip`；最终样例保留单列更新后的不同样本说明。Word16.0 独立只读打开、测量并渲染10页，1张19×4原生表；产品PDF9页。所有页面及关键表页已目视，长标签、数值／区间、重复表头和来源说明可读，无裁切／重叠；n、R²、调整R²不再末行孤立分页。原DOCX摘要不变。`checked-export-integrity.json` 核验 ZIP 五项的CRC、清单长度／摘要、DOCX／PDF／Markdown与独立文件字节一致、表的有序两列身份及两组确切来源；默认无原始输入或完整样本集合。DOCX SHA-256 `9adebad0b117eaede8749786fd460f188de66964b9208f00ee64d5c4f76acee7`，PDF `d6e6a69231991a71b962dc6bc023257bc18ee752cb0078f079af95052d26e328`，ZIP `685dcc12cdb8624898a16240485301c93f11208e8305900f98ae4f624356dd8e`。
- 失败测试覆盖相同 n／不同记录、不同变量／相同样本、交集真实进入两次计算、限制后不可估计、失败后仅继续未完成侧、精确原选择、来源伪造拒绝、旧协议限制及只换一列破坏共同样本声明。最终独立真实联测1项、相关 Results／图形21项、最终 UI DTO／恢复4文件14项及相关出版／回流／格式检查通过。相关生产 lint、research／core／client／tests 类型检查通过；最终桌面构建 `.tmp/agent-cycle/ols-comparison-desktop-build-final-boundary.log` 退出0，既有 chunk／CJS import.meta 告警保留。运行入口 `apps/desktop/dist/启动Sestina.cmd`，驱动 `tests/agent-cycle/electron-ols-comparison.mjs`；`--origin-final --final-ui-check` 复用六次已完成结果，不新增计算。
- 公共门原始记录保持：首次本轮生产 lint 失败已修正；第二次生产 lint及14项类型检查通过，public-unit 因 `ERR_IPC_CHANNEL_CLOSED` 中断（根因未证明）。按原清单继续检查的日志 `.tmp/agent-cycle/ols-comparison-public-continuation.log` 记录 public-unit 61文件／458项、W26离线／评分、证据审计及G0通过；Agent-cycle 154文件通过、11文件失败，869项通过、17项失败，依原规则停止。本轮共同来源、原始DTO及分页三项曾失败，随后各自最终定向通过，不能将原日志改写成通过。其他失败包括已有旧格式40／44预期、budget_exhausted、原生canvas loader及SQLite恢复写入失败；与此前 `.tmp/agent-cycle/ols-public-final.log` 同错误可对照。另一次 Windows Pi DOCX comment 测试60秒超时原因未明，不能称为同一已知环境失败。公共门未通过，不宣称其后步骤已由该门执行。独立后续工具链、固定旧发行输入、发现、schema、foundation 65文件／397项、19项语法、公开仓库、文档、目录结构及架构均通过，日志前缀 `.tmp/agent-cycle/ols-comparison-independent-`。独立历史审计退出1，278个提交中36条私有路径问题，与此前 `ols-public-history-audit.log` 清单完全相同；不改写历史。
- 本轮88个已记录桌面进程身份及专用配置命令已退出、未留监听，见 `process-cleanup-checked.json`；Word只读实例及其辅助进程均已退出，见 `word-final-qa.json` 等。只清理本任务确切身份，其他任务和复用PID不触碰；公共及独立测试进程由各启动方按身份核查，未发现存活，最后真实联测登记的三个进程及其子进程也已退出，见 `final-integration-cleanup.json`；两个临时续跑入口已删除；不能确证归属的旧临时目录保留。任务自建且已无用的驱动生成器已删除。保留合成项目、最终构建、交付及必要失败证据。受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA-256 仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，未修改、未暂存。没有真实外部模型调用、新隔离后端、安装器、推送、发布或多平台验收。

<!-- ols-comparison-current-end -->

---
# 2026-10-29 W03／A04 受管多元回归与同稿选择更新：历史记录

**A→B Windows 本机功能与最终 Word／PDF 实物定向验收通过；整体未通过验收：公共门未完整通过，并有既有历史路径审计失败。** 从实际 HEAD `a8c5f4e6d46d3765dde901739fdf532bfb05cfcc`、最高格式51接续；最高格式现为52。此轮不宣称整个 W03／A04／ST-025、通用方法包体系或全部科研工作流完成。

- 新内建 `ols-hc3/1.0.0` 固定截距、无权重、1–8个明确映射的数值自变量、完整案例、OLS与HC3、双侧检验及使用残差自由度 n−k 的 Student-t 近似95%区间；不自动编码类别、变换、选择变量或作因果判断。每个字段的身份、含义、单位、缺失标记及研究者的独立观测假设进入受版本约束的准备确认；重叠缺失只计一次联合排除，保留逐字段缺失与来源位置。严格报告无效数值、非有限数和非零下溢；重复记录保留，可选主体标识检查不证明独立性。
- 数值实现使用中心化／缩放与带列主元的 Householder QR，明确秩、病态、近单位杠杆与数值完美拟合阈值。系数、推断、区间与协方差分别保留有效值或不可估计原因；极小概率通过对数表示，不能当作精确零；不能安全持久化的派生值逐项标识 `representation_unavailable`。采用纯标准库 Python 和既有 Windows LPAC、审批、Run、取消、失败及真实产物机制，保存实际代码、输入身份、准备快照和统计文件；读取、预览、保存、入稿及导出不隐式执行。有限但有差异的浮点输出按明确的尺度化容差独立核验，不替换实际产物。
- Results 的截距及各自变量使用稳定 term 身份，模型身份绑定完整方法／有序变量、准备确认、实际 Run 与输出。系数表、拟合说明、单系数 HC3 区间图和谨慎文字可在无外部模型的本地流程中生成，经 Review 与用户采纳进入同一稿件。新 Run 后可预览并选择更新；未选块及作者文字保留，作者改写遵循 keep／replace 并标记待校准，模型条件改变不能仅凭同名变量自动替换。旧图资产不改写；`ols-publication/1` 提供稿件可读的单系数版式。现有论文复现入口对 OLS 明确不支持，原描述统计／Welch继续使用各自合同。
- 格式52 `052-ols-hc3` 为兼容门，不改表或重写历史；格式51→52、原数据库保护、旧 writer 拒绝及备份／恢复定向检查通过。合同及来源记录编号说明见 [SCHEMA-052](../migrations/SCHEMA-052-OLS-HC3.md)。CSV 完整来源读取仍逐片校验授权与完整性，但受管分析不再把每个数据单元计为一次普通工具请求；保留已有实际工具预算与来源证明。
- 独立数值参考为 statsmodels 0.14.5、NumPy 2.3.5、SciPy 1.16.3，显式截距、`cov_type="HC3", use_t=True`；合成异方差及不同量纲数据对照系数、协方差、SE、t、p、区间和拟合统计，非零值相对误差 `5e-9`、零值绝对误差 `5e-12`。该参考只用于开发验证，不进入用户运行依赖。定向日志 `.tmp/agent-cycle/ols-final-targeted.log` 记录48项通过（含旧Welch与新结果／图）；最终真实受限 OLS 及相邻 Welch 定向日志 `.tmp/agent-cycle/ols-lpac-final.log` 为3项通过。
- built 桌面合成项目 `.tmp/agent-cycle/ols-20261029-final/合成 OLS 研究项目` 完成数据导入、准备确认、明确批准、真实分析、表／图入稿、用户采纳、选择更新、作者冲突处理和退出重开；`report.json` 记录 passed／reopened，Renderer 错误及外部请求均为0。第一 Run `run_14ffa1b5-79e0-4e54-8105-38d0d28dc906` 与第二 Run `run_7c7c9258-bb18-4d5d-a8e8-d2082bb04bcb` 各为41原始记录、3联合排除、38完整案例；本轮当前代码另经真实 Run `run_275f6c86-69f4-4af0-a344-2b94f724ef23` 执行，实际输出摘要 `8737a01be16869537fe8490c93a0602adbc76cea84cdd48953fdd5c394aac30a`，模型请求为0。现有稿件所选结果来自第二 Run；第三 Run 验证当前执行代码，并未自动替换稿件。
- 界面检查证据覆盖准备、系数表、图形及作者冲突的中英、浅／深／高对比、1100／1440宽度、100%／200%文本及键盘焦点；具体记录和截图见同目录 `report.json`。较早实物发现的表格末行单独分页、图文字过小已修正；Word 的数字／英文拆行定位为导出覆盖了正常单词换行设置，补充失败测试后修正，相关导出与回流测试37项通过。Results 修订提示明确修订不同不表示 Run 不同。最终校核产品 PDF 9页逐页视觉通过，证据 `product-pdf-qa/checked/`；独立 Word 16.0 已只读渲染10页，1张22×4原生表、1图，源摘要不变。最终 Word 10页逐页视觉通过，证据 `word-qa-checked-pages/`；原第4／6／8页的35、1.76、2.34和960均不再拆字，长变量名、跨页重复表头、区间与图形可读，无裁切或重叠。
- 最终文件位于 `交付样例/最终校核多元回归稿件.docx／pdf／md／zip`。DOCX SHA-256 `9a09e40890d1e08c058362b41dc5c75bd503604daa547fb7b33dc563ae276f73`，PDF `91a150ed6c8f87b22c2867df2d070bba699b47e3ba885b98d81d1ea7ca5f6626`；`checked-export-integrity.json` 核验 ZIP 中 DOCX／PDF／Markdown 与独立文件逐字节一致，另含确切图形资产、数据清单及来源索引。`report.json.checkedExport` 保留全部摘要；重新导出未执行新分析，退出重开再次通过。最终构建 `.tmp/agent-cycle/ols-desktop-build-checked.log` 退出0，已知构建告警保留。
- 最终桌面两次打开的实际 Browser／GPU／Utility／Tab 共8个进程身份均已退出，证据 `process-cleanup-checked.json`；独立 Word PID34404及辅助进程7616均已退出，见 `word-qa-checked-vbs.json`。此前任务独占的超时 Word 已按确切身份清理；不清理其他任务或身份不明的应用。删除任务生成且已无用的旧驱动构建器，保留合成项目、构建、实物和失败证据。
- `verify:public` 日志 `.tmp/agent-cycle/ols-public-final.log`：生产 lint、所列14项类型检查、public-unit 458项、W26离线／评分、采纳证据审计和G0合同通过；Agent-cycle 记录773通过、43失败、44跳过，公共门未通过且后续公共步骤未执行。失败同时包含受限环境的 Windows LPAC／进程启动、旧格式预期及当时未完成的新 OLS 检查等，不能一概归为单一原因；随后针对新 OLS 失败完成修复并取得上述定向通过、真实 LPAC另行通过，但不改写原公共失败，也不声称其余失败已验证。独立 foundation 日志 `.tmp/agent-cycle/ols-foundation-final.log` 为397通过；独立历史审计 `.tmp/agent-cycle/ols-public-history-audit.log` 仍报告 HEAD 历史状态文档中的36个私有路径问题，未重写历史或弱化检查。
- 桌面运行入口为 `apps/desktop/dist/启动Sestina.cmd`；合成项目、真实统计、过程图与导出材料位于上述 `.tmp/agent-cycle/ols-20261029-final/`。未使用旧工作树、未调用真实外部模型、未增加隔离后端、制作安装器、推送或发布。用户已有的 `tests/post-0.2/foundation/progressive-brief.test.ts` 不修改、不暂存；保留其他已有材料。

---

# 2026-10-29 同稿复现选择更新与完整返修交付：历史记录

**本轮 A→B Windows 本机功能与最终可读实物验收通过；整体未通过验收：公共门未完整通过，并有既有历史路径审计失败。** 从 `bdda863211265445421a527b742c49c27354c03c` 接续，最高项目格式继续为51，无新增持久字段、迁移或分析方法。仅在本工作树实施，不使用旧 Sestina-v1.0。

- A：复现报告进入既有来源状态与逐块更新流程。Kernel 依据合同组、确切原文和目标身份列出已采纳候选；不按标题、时间或“最新”替换。预览包含新旧合同、规则、方向、实际比较、执行身份和报告原文；相关未采纳、不可核验及无法确定的关系分别说明。
- 同一 manuscriptId 中保留章节／块身份、未选正文、Results、图形、引用与书目。作者改写须明确 keep／replace；keep 仍是待校准的作者解释，不能冒充新报告原文。选择、报告与结果来源一起校验。预览和取消不采纳；保存生成普通草稿，沿原 Review 与可信用户确认追加正式版本。
- 预览摘要绑定确切稿件、选择和报告状态；使用既有 SQLite 候选登记写事务，在最终入库前再次同步核验。受管选择意图使重复请求和中断恢复保持同一结果，不重跑分析。所选报告和材料的真实回执、Review 终态及隐私删改证明通过公开 repository 核验。
- B：现有交接区增加确切稿件、正式回复、其实际引用矩阵及意见范围的统一返修预览。核验项目、版本、回执、摘要和已有结构化改稿在所选稿件中的适用性；显示历史版本、未完成状态和需作者判断的自由文本，不自动关闭意见。
- 作者可以明确选择同组、同目标、确切原文对应的可核验历史报告进行新旧规则比较。逐条依据复核绑定回复文字与当时报告状态；后来相关规则、来源或文字改变会失效。普通保存和模型候选不能创建或改写该复核。无新增持久字段，旧无复现依据回复的摘要路径保留；不开放从旧合同新建分支。
- 返修 ZIP 从同一冻结选择生成稿件 Markdown／DOCX／PDF、正式回复 Markdown、所选范围矩阵 Markdown／JSON、明确纳入的已引用报告与比较清单以及版本索引。原始数据、完整分析输入、未选意见和无关 Run 不自动附带。生成与保存前后重核；文件名冲突使用原子不覆盖发布。最后重核失败不报告成功，可能保留发布前已完整写入和核验的目标文件，不按路径清除可能已被外部替换的用户文件。
- 必要构建修复：独立 Research Room 与桌面复用本机原生依赖闭包，同时携带 PDF 解析 worker 与标准字体。工作区外真实加载 canvas 并绘制 PNG、解析 PDF 和打开 Kernel 文本的最小回归通过；不只是 external 打包。只声明本机 Windows x64 开发构建，未执行安装器或多平台发行验收。
- 当前桌面入口 `apps/desktop/dist/启动Sestina.cmd`；最终构建日志 `.tmp/agent-cycle/manuscript-revision-delivery-desktop-build-final.log`。连续驱动 `tests/agent-cycle/electron-manuscript-revision-delivery.mjs`，原验收与 keep 冲突证据在 `.tmp/agent-cycle/manuscript-revision-delivery-20261029/`；最终可读副本位于其 `final/`。过渡样例的压测重复文字和旧式超宽表导致实物阅读未通过，原件保留；最终副本由作者明确编辑并 replace 已采纳可读报告，不暗改旧报告。
- 根受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` 开始 SHA-256 为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，本任务不修改、不暂存；其他用户已有和未跟踪材料保持。未调用真实外部模型、推送、投稿、发送邮件、同步云端或发布。

- 最终项目 `final/合成返修交付项目` 沿用同一 `rman_5W3C884EPJVEQYK24C7DSDDTJX`：原正式 revision `rrev_6NYXNCSX9X0FA08M4QAVSEKKG6` → keep 后 `rrev_4G3HFD9TPXR06QWX15PW1YF8C3` → 明确 replace 可读报告后 `rrev_5SP9GCZ63Z3BY6H3Q5BT19RF1P`／receipt `rrcp_14KXJ7BHGD616GHHEBR56VNCKC`。最终 draft `md_f6052e1fe46e47637b9e39874f489ae6`；正式回复 `rrev_2J144AJNH0NRYJ3SAMWY65CV3N`，对应矩阵 `rrev_17YX9G2XYR2QP89Z57CFC54GHR`。`final/report.json` 为 passed／reopened，Renderer 错误和应用外部请求均为0；副本保持原有一个设置模板和一个真实 Welch Run，不新增分析。
- 实物在 `final/交付样例/`：15项 `完整返修交付包.zip`、`返修稿件.md／docx／pdf`、`正式逐条回复.md`、`意见处置矩阵.md／json`。ZIP SHA-256 `f954524d107321abcc90f869f69150bc6c0be9a0d083b8e5d8aa7c3c12741c6d`；DOCX `071f86282bfcf6ecc7e3ec9848f5ee32acc428718583049c69792da36950c72b`；PDF `6e516788f132e0aef3113aef846511333033678965b0557b48cd953cd2a1bbfa`。CRC、独立文件与包内对应字节、索引9项长度／摘要一致；三份报告的正文／历史比较用途明确。真实 Word16.0 11页／5张原生表、产品PDF10页均逐页目视，Word验收副本编辑／保存／重开通过，原件摘要不变；少量英文及长标识自动断行，未见裁切、重叠或数值丢失。证据 `final/word-qa-report.json`、`word-pdf-qa/`、`product-pdf-qa/`。
- 实际 built 路径完成 keep 与 replace、旧新跨合同关系、故意错配拒绝、不同规则同目标逐条复核／矩阵和回复采纳、冻结导出、退出重开。最终界面60组截图覆盖受影响版本预览／意见表的中英×浅深高对比×1100／1440及100%／200%文本，另有原 keep 冲突12组；实际Tab／Shift-Tab和方向键检查通过，无横向页面溢出。恢复沿已有未完成矩阵 Review 继续确认，没有重复创建。

- 本轮新增与相邻稿件、意见、复现、DTO、冻结导出、重复恢复和过期／并发基线回归通过；修改的生产代码 lint、公共入口所列14个包类型检查通过。实际公共入口 `node scripts/run-public-shared-gates.mjs` 的 public-unit 为458项通过、0失败，包含修复后的独立 Research Room 生产构建与工作区外原生加载。W26 离线／评分、采纳证据审计、G0 合同也通过。完整日志 `.tmp/agent-cycle/manuscript-revision-delivery-public-final.log` 和 `public-final/public-unit.json` 保留。Agent-cycle 全量日志完成53个文件后执行中断，没有生成完整 `agent-cycle.json`，不声明其余文件通过，不制作虚假的汇总通过回执。
- 公共检查暴露的直接相关兼容问题已经修正：旧39／40／46格式预期改为真实当前格式及完整迁移链，未来格式夹具使用当前值加一；原行／字节、冻结旧 writer 拒绝、失败回滚、备份与恢复保护仍在。`host-execution-format` 完整6项及加强断言后受影响2项通过；`kernel-start` 完整2项通过；桌面恢复、Windows Pi completed／备份／重开、managed-boundary 和 Results 待校准 Review 定向回归通过。未扩改其他未执行的历史格式测试。
- 基础门首次为350通过、3失败、43跳过，6个失败文件中的四组进程夹具仍未处理 canvas。现共用夹具复用生产原生依赖复制，独立临时目录 Node 实际加载二进制并生成 PNG；四组真实 crash／race／restore／G5 回归45通过、0跳过，证据 `public-final/process-fixture-final.json`；共用夹具的 W23 staged 中断恢复也通过。另两文件的旧格式预期已完成上述定向修正，未将原失败 JSON 改写成成功，未无依据重跑已有效通过的长时间检查。
- 后续独立检查：固定旧源／配方、旧发行夹具输入、发现与021–025结构、脚本语法、公开仓库、111项文档链接、目录结构与架构检查通过。历史审计 `audit-public-history.mjs` 实际退出1，报告34个状态文档历史 blob 含私有工作路径；基线 HEAD 及祖先 `a6cbb94` 的 blob 已含该问题，本轮未引入，不改写历史或弱化规则。修改文件 lint 已实际运行；既有 `windows-pi-cycle`、`desktop-recovery`、`process-harness` 和 `process-race` 测试诊断仍存在，与 HEAD 对照无新增。它们不在公共生产 lint 的范围内，不能据此宣称全部修改文件 lint 通过。

接口说明维护于 SCHEMA-046 与 SCHEMA-043。本轮本地提交包含实现、必要兼容修复与本段状态；最终合成项目、构建、样例和必要失败证据保留在上述入口，未提交项目状态或输出。收尾清理记录见本轮目录 `cleanup-verification.json`；仅按本任务确切启动句柄、PID／时间和专用 profile 核查，不处理共享 MCP 或其他会话进程。

---

# 2026-10-27 W04／W06 Welch 复现与具体比较项回复依据：历史记录

**A→B 连续实现已完成，Windows 本机功能定向验收通过；整体未通过验收：公共门在既有 Research Room 构建错误处停止。** 从 `a0b4ea47a5752b4c4fdb4d3f885b9366199e6c8c`、格式50接续，最高项目格式为51。不将整个 W04、W06、ST-029／ST-031 或执行包标为完成；未调用真实外部模型、增加隔离后端、制作安装器、执行全平台门、推送或发布。

- Welch 复现合同1.1.0复用 Results 的组 n／mean／样本SD及有序 contrast 差值／SE／df／t／双侧p／95%CI端点。明确比较组减参照组；反向保持待确认。论文方法、单双侧、置信水平、报告值性质、精度、样本口径、单位及容差分别冻结。有效n用records，t／df／p用dimensionless；差值、SD、SE和区间不套用偏移换算。缺资料、缺结果、不可估计、未执行、失败和未知分别保留，不补0；p阈值只在原文与显式区间及端点完全匹配时比较。
- 事前入口可复制已准备但未执行的完整分析设置，先冻结合同，再单独批准和启动 Run。事后明确选择真实Run；只改规则后复用结果保持post_hoc。保存、复制、读取、比较和导出不启动分析。合同1.0.0、旧报告和已有执行身份保留；新报告的 `presentationVersion: welch-readable/1` 使用逐目标两列表，完整冻结合同与比较仍在机器清单，旧报告无字段时继续原字节。
- 意见项可绑定多个已采纳报告的具体目标；Kernel生成并重新核验报告／合同／目标、摘要、正式artifact／revision／真实receipt、冻结比较与实际Run／Results。未采纳、跨项目、错目标及伪造字段被拒绝。未比较项能说明未完成，不能证明复现成功；回复采纳不证明科学解释、正式改稿或意见关闭。手写回复走同一路径，无模型依赖。
- 相关变化按所选目标、原文范围、输入、方法、规则、方向及实际比较传播；历史仍可核验、相关新版本需复核和来源无法核验分别呈现。作者明确更换并逐条复核，保留旧快照、未选意见和正文。正式矩阵与回复按所选意见核对依据一致性。带复现依据的矩阵导出重新核验，JSON使用版本化wrapper保存round与reproductionStatuses，旧无绑定JSON保持原形状。损坏的最新意见快照明确阻断，不能静默退回旧草稿；损坏直接依赖时原材料完整性检查可阻断整轮读取。
- 格式51追加 `051-welch-reproduction-opinion-evidence`，无DDL和历史改写；50→51、旧复现及意见前向升级、旧writer拒绝、备份／恢复／只读上下文定向检查通过。修复两处稿件入口把来源目录显示ID误当报告候选ID的问题；没有扩建Office往返、书目或通用稿件更新系统。接口说明维护于 `docs/migrations/SCHEMA-045-PAPER-RESULT-REPRODUCTION.md` 与 `SCHEMA-043-OPINION-REVISION-REPLIES.md`。
- 连续验收项目为 `.tmp/agent-cycle/welch-reproduction-opinions-20261027/合成 Welch 论文复现与意见回复`；驱动 `tests/agent-cycle/electron-welch-reproduction-opinions.mjs`，只读重开用 `--smoke`。`report.json` 为passed且reopened。项目只有一个未执行的设置模板Run及一个真实分析Run `run_adac34b2-7a28-448d-a0aa-78ac29cbe3e7`；真实LPAC清单与原始 `交付样例/真实Welch-statistics.json` SHA-256 `e80e59f89888b99616a928268ef3e13b2bd44dc3bff4a6328c06be5edb888a41`已核对。两组有效n=3／4，输入9、所选8、未选1、所选缺失1；差值4.916666666666666 points，双侧p=0.07522917585441818，95%CI=[-0.7830647568564402,10.616398090189772]。模型请求为0，不把合成技术演示当作原论文或科研有效性验证。
- 事前报告 `mat_971351379a47f3db734f24840b823ad8` 保留符合、差异和缺资料三项；只将首项目标容差0.0001改为0后，复用同一Run得到事后报告 `mat_3f1b0cdaf393977330eb0c662ce5238c`，仅相关回复提示复核。选择更新保留未选回复、原作者文字及原稿；随后通过作者编辑明确说明新旧规则并重新Review采纳。可读报告 `mat_79d6d44678d2d9e64838d862eb6772d2` 不改比较快照。可读稿件从既有新建入口另存独立稿，原意见稿件基线保持，未宣称既有稿件支持原地替换复现块。
- 最终实物在该目录 `交付样例/`：`最终可读论文结果复现说明.md`、`最终可读目标与比较清单.json`、`最终可读复现稿件.docx／pdf／zip`、`最终已采纳逐条回复.md` 和 `最终意见处置矩阵.md／json`。最终稿件 `rman_5MTN8DJNGH1KWKQYVZ88DZZTA8`，正式revision `rrev_77N7RNMYQ04MMWNTM09VNKK2ZA`／receipt `rrcp_7A1D3NVTSGFY913WSESFNFG7V1`；回复revision `rrev_67NRVN9J4HFK5JREY8N0MZMEDJ`。ZIP内5项及其中DOCX、PDF、Markdown与独立交付字节一致；`final-delivery-integrity.json`保存摘要。最终DOCX SHA-256为 `9a4f131e61f2ea6fe4080576950fdfc08b38f9e8feaca0dbb0f46ce9427e1cb8`，PDF为 `d1d9c8b0141db424b7f859421c47fba935a6899d6678c119a1072b4772cf136e`。原生Word11页与产品PDF10页均目视，关键数值、方向和状态清晰，原件摘要不变；默认渲染器缺LibreOffice，使用独立、只读Word实例生成渲染证据，已退出。
- 实际built界面完成中英×浅／深／高对比×1100／1440×200%共72组合，另补中间换算值、单位／完整方向及第三项目的6张细节取景；实际Tab／Shift-Tab、可见焦点和表格ArrowRight横滚已检查。无Renderer错误及应用HTTP外部请求。最终桌面构建日志 `.tmp/agent-cycle/welch-reproduction-desktop-build-5-final.log` 退出0，可运行入口 `apps/desktop/dist/启动Sestina.cmd`；既有chunk和CJS import.meta告警保留。
- 新增及相邻复现、意见、稿件入口、DTO、版本影响、迁移恢复定向回归通过；受影响Research／Core／client／agent-cycle类型和修改文件lint通过。`pnpm verify:public`已运行：生产lint、所列14个包类型通过；public-unit 457通过、1失败，在 `apps/research-room/test/production-entry.test.ts` 调用未修改的 `scripts/build-research-room.mjs` 时因既有 `@napi-rs/canvas` 原生 `.node` 未外部化而构建失败，后续公共步骤未执行。日志 `.tmp/agent-cycle/welch-reproduction-public.log` 和 `public/public-unit.json` 保留；不弱化公共门、不扩成独立构建修复工程。后补可读报告及导出改动均完成相应类型、lint、定向测试与最终桌面重建。
- 收尾按报告的确切PID／启动时间／专用profile及Word独立实例检查；`cleanup-verification.json`记录专属进程和监听核查。删除专用profile、空渲染探测目录及确认重复的任务输出，保留构建、合成项目、历史和最终实物、必要恢复证据。不处理共享MCP、其他会话或用户程序。受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA-256仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，不修改、不暂存；已有和未跟踪用户材料保留。

---

# 2026-10-27 W03／A04 受管 Welch 分析与区间图：历史记录

**本轮 A→B 连续实现，Windows 本机定向验收通过。** 从 `00247876798843542bf9ef7c275ac81a719f2152`、格式49接续，完成一个有边界的 Welch 两独立组均值差方法，以及确切 Results、95% CI 图、稿件、选择更新与本地交付。最高项目格式为50。本记录不将整个 W03／A04／ST-025、W04 或通用方法包平台标为完成。

- 新内建方法为 `welch-two-sample/1.0.0`，算法 `sestina-welch/1.0.0`。固定比较组减参照组、两独立样本、无权重、双侧、零假设差值0、95% Student-t CI；不做方差预检或 pooled 切换。数值变量含义／单位、观察／样本单位、分组变量解释与研究者独立性判断显式冻结。新 Run 缺分组解释时 Kernel 拒绝创建；历史 Run 的空字典不补写、不改身份。
- 复用准备与授权链：原始记录完整保留，选择／未选组、缺失、各组有效 n、方向及准备规则进入冻结快照。已提供单位标识时，最终有效样本中缺失、重复或跨组单位标识阻断执行；未提供时明确 `not_provided`，技术行号及完全重复行不是独立性证明。
- 真实执行复用 Windows LPAC／纯标准库 Python，未增加运行依赖或隔离后端。Student-t 概率采用注明 jStat1.9.6 MIT 来源的受限不完全 Beta 实现与有界分位数反解；近零 t 使用稳定互补计算。方法来源、固定参数、输入／输出合同、数值实现版本、代码和运行环境进入既有执行身份。Kernel 重新计算并核验真实产物，保存原字节；无效 JSON 和数值不匹配保留受限原产物并明确失败，不替换成预期输出。按 id＋version 分派，旧描述统计分支保持。
- 每组有效 n／均值／样本 SD、有方向差值／SE／Welch–Satterthwaite df／t／双侧 p／CI 和样本流均有严格类型。样本不足、双方零方差和数值无法可靠估计保持不同原因及 null；单方零方差可估计。非有限或超出既有输入界限的值被拒绝，概率下溢不写成精确 p=0。独立性、代表性、实际意义和因果解释仍由研究者判断。
- Results 对比绑定带完整 `contrast:{referenceGroup,comparisonGroup}`，不是单组 mean。新本地确定性结果表／观察稿入口不调用 Pi 或模型，不新增分析 Run；其不可变基线摘要、用户指针、编辑和真实 Review／receipt 共用原材料管线。支持中断恢复、无效来源单独列示与重开；本地研究者说明入稿为 `author_claim`，不伪称模型生成。W04 的新方法复现映射明确不支持。
- 专用规格／绘图类型为 `welch-mean-difference-ci`，材料标记为 `welch_mean_difference_ci`。点与95%区间及零线只来自确切核验的 Welch 投影；原始表提供方向、单位、两组 n 和区间端点绑定。新版明确选择 `welch-publication/1`，960px画布、20px组名及18px数值／轴／说明适合稿件缩放；缺省仍严格读取旧1440布局。标题／精度变更生成新图版本，不重跑分析；旧图资产与身份保持。
- 旧／新输入、准备、方法、组方向、字典、运行环境和数值均可比较。主验收分别选择 Results 表、稿件图块及结果块更新，经真实 Review 采纳；未选块和作者长说明逐块保持。另在观察稿中实际改写作者文字后只更新表格，原文逐字保持且仍 `needs_calibration`。反向组别为 `mapping_uncertain`，不能静默替换。旧 Run／稿／图继续读取，不后台改写。
- 最高格式50追加 `050-welch-two-sample`，无 DDL 或历史改写。格式49／48升级、旧 writer 拒绝、备份恢复、只读上下文及原账本保持已验证。方法、Results、图形和恢复说明维护在 `docs/migrations/SCHEMA-047-ANALYSIS-PREPARATION-STATISTICS.md`，许可补入既有 THIRD-PARTY-NOTICES。早期实际合成 Run 的两种精确旧生成代码摘要及环境身份保持可核验，未放宽任意代码。
- 最终主验收项目为 `.tmp/agent-cycle/welch-20261027/final/合成 Welch 研究项目`，恢复驱动 `tests/agent-cycle/electron-welch.mjs`，只读恢复可加 `--area=.tmp/agent-cycle/welch-20261027/final --smoke`。第一真实 Run `run_c426bc8f-5ba7-479c-a9c8-d54c19c0ff66`，第二 `run_7e13f2ec-e9b8-43f2-bcf7-4fa4082d1334`；两次均9输入、选8、其他组1、所选缺失1、参照 n=3／比较 n=4。实际输出独立留存为 `真实分析-1-statistics.json`／`真实分析-2-statistics.json`，摘要及 attempt 在 report.executionProof 内；模型 attempt 和请求预算均为0。
- 两次差值分别为4.916666666666666／5.416666666666666 points，95% CI分别为[-0.7830647568564402,10.616398090189772]／[0.6960355656183213,10.137297767715012]，双侧p分别为0.07522917585441818／0.032497588977722。这些数字不自动成为显著性或因果结论。独立 SciPy1.18.1／NumPy2.4.6 用 `equal_var=False, alternative="two-sided"` 和95% CI重算两份真实输入，7个输出量全部通过，最大相对误差3.828159638269825e-15；记录为 `final/数值参考核对.json`。冻结参考还覆盖非整数df、交换组、df=1／9998、单方零方差、极小p／下溢、近零t及不同数值尺度；测试标准 t／df／p相对误差2e-10、CI端点2e-9，不当作全部输入的全局误差保证。参考环境不是产品 Python。
- 独立边界项目 `.tmp/agent-cycle/welch-20261027/boundary/合成 Welch 研究项目` 实际执行 `run_c1011ac7-abe1-489a-b190-9d61778c5805`：两组 n=3／4、SD=0／0，明确 `not_estimable/both_zero_variance`，差值、SE、df、t、p与CI均null；Results及图形没有伪造点、零差或区间。主项目始终只有上述两次分析，边界运行独立记录；较早过渡合成项目及失败诊断保留，不重跑用户历史研究。
- Markdown／DOCX／PDF／ZIP从同一核验投影交付。实物在 `final/交付样例/`；最终稿 `rman_7JH4DC6P79NKXGG31NDTM1W8J5`，正式 revision `rrev_3PJRQP3N8Z1KNE8PMRQB27KFD9`／receipt `rrcp_2ARJPFQAMXK3HD7VQT1M6NWK6H`。图 revision `rrev_2NB371ZS41MJ10EAJFQ4H0MM1N` 绑定第二次实际输出 `b2ed056b14dc71c25f1a31c0b0f26288e294863a3f246b7aa51b4882164b8b2b`；DOCX内嵌960×554 PNG与ZIP确切图资产字节一致，8项索引全部大小／SHA通过。
- 真实 Word16.0与产品PDF各8页均逐页目视；两张独立原生表在副本分别编辑、保存、重开，原DOCX SHA256保持 `34b6f901bf2c915e4d85dc1f87434d7180d75c1f28fe25de11bacc88b9c5ca06`。最终PDF SHA256为 `7de6f94a0085e9da9e5127db2aef7075c4dddf107cad122508b0e57616a617ad`，ZIP为 `9a4a7775847bdac933ec6d0279b0a7b65b07ca05fb4f984539b8af52941d61b8`。Word第3页有95%跨行拆成9／5%的自然换行小瑕疵，数值未丢，表与图的置信水平完整。Word／产品页无裁切、重叠或缺字。默认文档渲染器缺LibreOffice，实物依据为实际Word与PDF渲染，见 `word-final-current-report.json`、`final/word-final-current-integrity.json` 和 `pdf-final-current/`。
- 两张新结果表暴露的Word自动合并问题已通过最小空段分隔修正；DOCX生成器1.0.2，外改解析器1.0.8保留旧生成文件及解析快照。相邻文档／书目28项及旧快照回归通过，不重建Office或外改系统。受影响Research／Core／storage／research-store／application／ports／Room server／client／Desktop及agent-cycle类型、修改文件lint通过。Welch数值9项、图形边界9项、真实隔离与综合Review／入稿／篡改／恢复／方向／选择更新、相邻描述统计及旧图形定向回归通过，批次重叠不累计。
- 主报告 `final/report.json` 为 `passed=true`、`reopened=true`；五类受影响界面覆盖中英×浅／深／高对比×1100／1440×200%共60组合，另在最终build8对两张Welch表完成24组合，核对数字不拆行、间距、焦点与方向键横滚。边界报告 `boundary/report.json` 为passed，含24组合。均无Renderer错误或应用外部请求；只读重开复核实际输出、三版冻结图形与完整正式稿。最后构建为 `apps/desktop/dist`，入口 `apps/desktop/dist/启动Sestina.cmd`，日志 `desktop-build-8-final.log` 退出0；既有chunk及CJS import.meta告警保留。未运行全仓verify／verify:public／verify:platform，未制作安装器、推送、发布或调用真实外部模型。
- 收尾依据各报告的PID／启动时间／专用profile与子进程记录，正常关闭桌面、测试和Word实例，复查任务进程及监听端口为0；删除专用profile、诊断临时脚本及空渲染探测目录，保留构建、合成项目、实物及必要证据。PID14320后被Codex node_repl复用，核实不同启动时间和命令行后未操作；未处理共享MCP、其他会话或用户程序。根复核为 `cleanup-verification.json`。受保护测试原SHA256 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`保持，不修改、不暂存；用户其他已有和未跟踪材料保留。

---

# 2026-10-26 W02／W05 书目条目与稿件引用：历史记录

**本轮 A→B 两阶段连续实现，Windows 本机定向验收通过。** 从 `497b41006a27af1282c5396add7e86d1fb31e3f2`、格式48接续，完成用户授权的 A（确切已采纳书目条目与实际原文来源绑定）和 B（统一交付与选择性元数据更新）。最高项目格式为49。不将整个 W02／W05、A02／A10、ST-024／ST-034／ST-063 或规划包标为完成。

- 正式书目关系绑定 artifact／revision／真实采纳 receipt／entry ID／内容摘要／投影版本及研究者说明。Kernel 从原条目生成作者、日期、题名、出版信息、DOI／URL，保存、读取、Review、导出重新核验；原文 sourceRef、quote、locator 和访问／已读范围独立保留。未绑定字段保持缺失，DOI／citekey 冲突不自动合并或选条目。
- 关联及元数据更新生成普通稿件草稿，经原 Review 和可信用户确认采纳。选择性更新只改变所选引用；历史绑定、未选记录、正文、Results、图形和意见关系保持。预览绑定正式头，重复请求核对不可变草稿，不自动调用模型、联网检索或重跑分析。
- 格式49追加迁移 `049-manuscript-bibliography-bindings`，无 DDL、无历史改写。读取、升级、备份恢复和旧 writer 边界一起推进；原无绑定稿件的 JSON 与生成参考文献保持历史行为。接口说明继续维护在 `docs/migrations/SCHEMA-046-MANUSCRIPT-WRITING-WORKFLOWS.md`。
- Markdown、DOCX、PDF 和本地交接消费同一核验投影。交接索引1.1.0记录实际使用的书目版本和条目；可选附带本稿所引条目子集的 BibTeX／RIS／CSL JSON，默认不附带全库。外部文件的自报书目不成为本地可信关系；原正文书签协议不变。
- 验收恢复入口为 `tests/agent-cycle/electron-manuscript-bibliography.mjs`；状态、独立项目和样例在 `.tmp/agent-cycle/manuscript-bibliography-20261026/`。指定上一轮正式稿实际没有原文引用记录，因此原件保留，在副本经现有入口导入三份合成原文、采纳矩阵／综述、新建带引用稿件，并复用既有 Results 和冻结图形。合成协议只访问本机服务，不是科研有效性或真实模型质量证明。
- 实际桌面完成导入／采纳含冲突的书目 → 两条来源选择确切条目／查看差异 → 取消及未保存正文保护 → 保存草稿／真实 Review 采纳 → 退出重开 → Markdown／DOCX／PDF／所引书目交接 → 追加书目版本 → 仅选择甲引用更新 → 再次采纳、重开及历史导出投影核对。稿件为 `rman_154EJTE8ZZRDGJF7DJW0EFJ38F`。绑定稿正式 revision 为 `rrev_69CADWHCXE38QHAXAVFBPANAPF`／receipt `rrcp_5PA8ADB6P0R9BNRH4V9JFJMH3V`；选择更新后为 `rrev_3198TR02G0VPAYF8SPY1G71BXW`／receipt `rrcp_4C2WBHNBAS0079TJ3V9JYKGWQ5`。甲使用书目 v2，乙仍使用 v1，丙未绑定；历史 v1 冲突仍可核查，正文、引文、访问范围、Results、图形与来源状态逐项保持。
- 最终主证据 `report.json` 为 `passed=true`，包含真实 Review 回执、两次重开、历史／当前导出身份、Word 回流及截图。绑定／冲突预览与选择更新各覆盖中英文×浅／深／高对比×1100／1440宽度共12组合，200%文字、长说明／标识和键盘操作通过；较早失败保留在 previousFailures，不计为成功会话。最终 Renderer 错误0、外部请求0。
- 两版实物文件在该任务目录 `交付样例/`。初次绑定 DOCX SHA256为 `990642488fa8ac9fbf711372c2941d000e7fae1863dfcb2a9023c657fc49f83c`，PDF为 `72f44b185ba1cc5ca885c0fc4560e665914ce53535b36ffd22bb7dc36a6c0591`；仅更新甲引用后的 DOCX为 `5416092aee07134d0dbdd5ca5108dece014f8ab08c6e1098337e3ffde87bfdb5`，PDF为 `a5741a27fb6c357bcc853287a965e87bf7c90e0445f52698cab0cd9a67560797`。两版产品 PDF 与 Word16.0实际渲染均为12页，独立提取作者／日期／题名／DOI并目视核对全页概览和受影响页，无缺字、重叠或裁切。Word中原生段落及表格的编辑、保存重开通过；原导出摘要保持。默认文档技能渲染器缺少 LibreOffice，未安装全局依赖，实际版面依据来自现有 Word 驱动与 PDF 渲染。
- 独立 DOCX／ZIP核对确认两版均保留259个书签，其中47个作者锚名称完全一致，PNG及交接的四项图形资产字节相同。更新版索引1.1.0的14项文件全部与 ZIP 字节数和 SHA256对应；另含索引自身。六个书目附件分别只含 v2 的甲或 v1 的乙，每种格式各一条，未复制未引条目或丙来源；初版三个附件各两条。跨格式关系明确说明个人／团体作者结构、精细日期与扩展字段的潜在损失；同格式 CSL JSON 保留实际条目原文。
- 实际 Word 对更新后 DOCX 的独立副本新增一处正文标记和一条普通批注，重开后259个书签、冻结清单、批注原文和范围保持，源文件摘要不变。桌面冻结导入、定位及保存外改候选通过：仅所选正文块变化，书目关系完全保持，正式稿不变。回流草稿 `md_6e39dfff60b88047f19129f4f887c3ac` 尚未采纳。批注对应正确 section／block／node，但因目标块已编辑及扩展身份未解释，保持 requires_confirmation；不冒充自动确认。Word字面下划线在内部 Markdown 中按既有规则转义，未丢失文字；不改解析器1.0.7或重新解释旧候选。证据为 `word-reflow-report.json`、`word-bound-verified-report.json`、`word-updated-report.json` 及两份 `pdf-*-verification/pdf-render-report.json`。
- 真实交付曾暴露导出把合法 `artifactId:revisionId:fragmentId` 错当 SHA256 的既有错误，已在 Core 和 Renderer 严格校验同一确切来源键，并加入真实形状正向及篡改反例，未放松身份边界。书目／稿件39项定向回归、外改41项回归及后续来源键／DTO／旧导出定向回归通过，批次有重叠不累计。格式49升级、备份恢复、旧 writer 和相邻格式48门回归通过；受影响 Research、Core、storage／research-store、application／ports、Research Room server／client、Desktop 及 agent-cycle 类型与修改文件 lint 通过，Word驱动与桌面驱动语法通过。未重跑已停止的全仓门。
- 原项目的7个 Run头及609条账本记录与副本逐字节一致，只新增两个合成文献矩阵／综述 Run，未新增分析运行；核对摘要在 `.tmp/bibliography-analysis-preservation.log`。最终可运行构建为 `apps/desktop/dist`，入口 `apps/desktop/dist/启动Sestina.cmd`；构建日志 `.tmp/bibliography-desktop-final-build.log` 退出0，既有 chunk 大小及 CJS import.meta 警告保留。重建沿用项目内 `.tmp/windows-execution/python` 作为 `SESTINA_PYTHON_BUILD_SOURCE`，不新增依赖、安装器或平台验收。
- 受保护测试原 SHA256 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd` 保持；用户其他已有改动和未跟踪材料保留。不运行全仓 verify／verify:public／verify:platform，不制作安装器、推送或发布。
- 收尾按本轮专用路径、记录的 PID／启动时间及命令行核对：18次桌面会话正常退出，5个 Word 验收实例均已退出，任务进程0，合成服务端口1083无监听；删除专用 profile 和无用临时补丁／探针后复查未重启。可运行构建、合成项目、导出样例和必要证据保留，清理事实记入既有 `report.json`；未操作共享MCP、其他会话或用户应用。

---

# 2026-10-25 W06 结构化稿件意见与自有 DOCX 普通批注：历史记录

**本轮 A→B 两个局部增量已连续实现，Windows 本机真实桌面闭环验收通过。** 从实际 HEAD `9d82ea4c798636d71747518510aeaa2f9cf2f5a4`、最高格式48接续。本轮只关闭用户授权的结构化稿件意见接线与自有 DOCX 普通批注导入范围，不将整个 W06／ST-031／ST-035 或规划包标为完成；最高项目格式仍为48。

- 意见轮次绑定确切已采纳 manuscript／artifact／revision／receipt；正文、图注／作者说明及规则表格单元格保留 sectionId／blockId、原文和精确范围。生成的附录、引用元数据与图形资产不能作为普通作者正文修改。多意见／多修改关系由作者显式选择，普通 TXT／Markdown 路径继续可用。
- 修改沿 KernelManuscripts 的不可变草稿、保存、Review、可信确认、append_revision 与真实 receipt 进入同一稿件。逐项记录目标与前后内容、旧／新版本和真实回执；稿件提交后关联中断可只恢复关系，不重复追加版本。当前正式头通过 artifact.activeRevision 与真实回执解析，不把较新的未采纳草稿当作正式头。未选块、并行文字、其他草稿、页面未保存编辑、引用／Results 来源与冻结图形保持。
- 自有 DOCX 解析器1.0.7在冻结材料内保留批注全文、外部原文、部件／ID／范围、作者日期与可识别线程状态。正文外改与批注分别选择。单一可靠块／普通表格单元格内的精确范围可预填供作者确认；失锚、重复锚、跨范围、点批注、未接受修订及不支持对象明确待处理。作者、日期和外部“已解决”只是文件自报信息，不授予本地权限或完成状态。相同冻结来源／解析版本／选择幂等，来源遗忘及跨项目边界保持。
- 回复区分真实已采纳文字、已有结果但未改稿、候选／待校准文字及未执行／暂缓事项。作者处置或所选依据变化后，须逐条说明理由并明确复核；Kernel 记录确切依据摘要，仅解除对应过期依据阻断，旧快照与其他失效原因保留，后续变化重新失效。复核后仍为 needs_calibration，不把文字采纳或“数字未变”当作科学验证。接口与持久化边界见 `docs/migrations/SCHEMA-046-MANUSCRIPT-WRITING-WORKFLOWS.md`。
- 实际 Word16.0在独立合成副本新增正文、普通表格单元格及暂缓证据请求共3条批注，保存／关闭／重开后批注与494个原书签保持。原 DOCX SHA256仍为 `b6daf700e841a49cbcc0f7c69cf67e1b88a450fda10ea46062d67e32c5b169cb`；带批注副本为 `4f79696a9f7c1da29e7571134916b56fde44e1dcd31d9e09510988b630151f9b`。文件位于 `.tmp/agent-cycle/manuscript-opinions-20261025/交付样例`；Word检查点为该任务目录的 `word-comments-report.json`。Word仅用于开发验收。
- 真实桌面在独立 `合成研究项目` 中导入3条批注、确认定位／处置；正式头推进后实际阻断旧位置，保留本地并行修改；只选正文两处修改，表格候选未采纳、表值仍3.5，证据事项保持 defer。最终仍为稿件 `rman_0NK32N9FFYK7GS8GN4CKNK8SBF`，新正式 revision `rrev_6MVCA8SCDXNGZK117W26A00EBG`、receipt `rrcp_2C3YAPYJTWMTHADQP0WEQWE1BH`、draft `md_d96c43fffab5d110db1e1317ad15221c`。已实际重开并通过既有界面恢复逐项回执关联，不重提已提交 Review。
- 意见矩阵经真实 Review 采纳，receipt 为 `rrcp_2G45DZTQQDRTAPT4N4CVAPXW9M`。两条受影响回复分别由作者复核依据，第三条暂缓事项的回复仍纳入回复集；三条回复保持 needs_calibration。正式回复 Review `rrvw_6WYPMWA8S677JWKJDC2YBEEKTV` 已 committed，回复 artifact／revision 为 `rart_3XNNT2FASZGJVPYF6VECQFZGD1`／`rrev_64A226CS703E8BTHHA3ECEN3DD`，receipt `rrcp_4NDEF7EZ0NRX6KJJNDHCYPSCD4`。再次关闭／重开后文字、处置、逐项关系与正式稿保持。
- 主桌面证据在 `.tmp/agent-cycle/manuscript-opinions-20261025/desktop-opinions-2026-10-25T07-57-20-760Z/report.json`：最终 `passed=true`，重开及外观矩阵通过，最后完整会话 Renderer／Electron错误0、外部请求0、cleanupErrors 0。批注预览、精确稿件定位／范围输入、多修改、冲突、回复依据／复核与上下文覆盖中英文、现有主题、1100／1440宽度、长内容、键盘与200%文字；历史失败保留在 previousFailures，仅将完成的最终会话作为通过依据。
- 同目录 `artifacts` 内真实导出：`采用后结构化稿件.docx` 221,402字节（SHA256 `1fee683125112c860b3bead6e94cd8a7761cb53659c0fb46eb1e688f3858fe38`）、`意见处置矩阵.md` 4,389字节、`正式采纳的逐条回复.md` 4,558字节。独立读回核对499个导出锚点与确切版本／回执，两处修改及并行文字存在，两个PNG资产名称／摘要与原基线完全相同。回复明确表格未采纳、证据请求暂缓、未跑分析且未验证新科学解释；矩阵逐项状态一致。复用既有真实 Results／图形，没有重新执行分析。
- 有效定向验证涵盖结构化修改／真实回执／中断恢复、版本影响／精确范围／表格与引文、DOCX解析与导入／幂等／遗忘／跨项目、严格DTO和真实固定 Pi 工具链。最终客户端29项通过；回复依据复核的新增核心综合用例与命令契约通过；同步读取隔离的4文件28项通过（`.tmp/opinions-final-memo-regression.log`）。其余有效格式／外改39项、意见Kernel／导入／回复23项、直接应用12项、表格1项与Research契约4项存在重叠，不重复累计。固定 Pi 的结构化 DOCX意见读取／保存／真实修改依据回复用例通过，不调用真实外部模型。受影响 Research、Core、Application／ports、Research Room server／client、Desktop 和 agent-cycle 类型及修改文件严格lint通过。额外整套 Research Room 测试目录类型配置仍有既有DOM／JSX及其他图形夹具问题；本轮客户端包及意见测试的定向类型检查通过。
- 最终可运行桌面构建为 `apps/desktop/dist`，可运行 `apps/desktop/dist/启动Sestina.cmd`。构建日志 `.tmp/opinions-desktop-reply-review-final-build.log`，exit 0，既有chunk体积与CJS import.meta告警保留。未运行已停止的全仓 verify／verify:public／verify:platform，未制作安装器、调用真实外部模型、推送或发布；不声称多平台验收、Word修订跟踪解释、批注回写或任意DOCX往返。
- 受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA256仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，未修改／暂存／提交；其他原有改动和未跟踪资料保持。只暂存本轮明确源码、测试和这两份现有文档，构建、合成项目、导出与证据留在本机。主闭环最终 PID 32136 正常退出，所有已记录任务桌面会话均已结束；独立只读补图未制造新冲突或写入研究状态，旧 R5→R6 的真实冲突阻断证据保留。最终按命令行／专用路径核对任务进程0，4043／2859／5236／8819端口无监听；本轮主验收和补图profile及无用临时脚本已清理，构建、独立项目、样例与必要诊断保留。未影响共享MCP、其他会话或用户应用。

---

# 2026-10-24 A02／A10／ST-035 Markdown 与自有 DOCX 外改回流：历史记录

**两阶段连续完成，Windows 本机定向验收通过。** 从实际 HEAD `a98d2f7032eac6333b5b94f7dc427b8c5e97a309`、最高格式48接续。本轮仅关闭用户授权的稿件外改回流范围，不将整个 ST-035、A02/A10 或规划包标为完成，不恢复历史 S10、全仓公共门或发布验收。

- 两种格式共用 Kernel 的冻结候选、稳定 sectionId/blockId 三方比较、选择性草稿和既有 Review／可信确认／append_revision／receipt。新 Markdown 以可读注释定位，新 DOCX 以唯一书签及生成器清单定位；确切基线、采纳回执、引用和来源绑定均回查本地。外部文件、索引、作者属性和修订作者只作线索，不能授予研究权限或已核验状态。
- 仅用户主动选文件才读入。原生入口对完整字节、文件身份和重复摘要核验，保留受管原始快照、解析版本与映射依据。相同输入可复用；文件变化或解析版本变化形成独立候选，不替换旧预览。不存在监听、扫描、同步、回写外部文件、远程引用获取或真实模型调用。
- 外改单独变化可选，本地单独变化保留；同块双方不同则明确冲突，可选本地／外部／合并全文。未选块、本地新增内容和页面未保存编辑保持隔离。预览绑定正式头及完整选择，正式头推进或来源失效后拒绝旧预览。重复确认不产生重复修订，无变化不追加空修订，中断后可恢复候选和 Review。
- 修改后的来源文字需复核；结果文字或数值修改保留历史依据并标为 `needs_calibration`，不继承原来的已核验背书。采纳文字不验证新的科学解释，不改写分析结果、Run 或冻结图形。恢复数值核验须经过实际来源核对。外部编辑者身份为 external_editor／unknown，现有 author 编辑类别不认证真人身份。
- 历史稿新增“从此版本继续写作”：明确复制该版本为独立可编辑草稿，保留其他探索稿和正式头。真实恢复还修正了外改候选被“最新创建草稿”误阻止的问题；真实保存回执和当前正式头仍必须匹配。读取和交接只在一次同步只读调用内复用已核验来源，调用结束清空，不跨异步或写入缓存；每个依赖根仍独立执行深度、数量与循环边界。
- DOCX 生成器1.0.1限制书签为40字符并检查唯一性，修正 Word 实际打开会截短旧42字符锚点的问题。旧1.0.0完整定位仍可核验，截短定位不会猜测恢复。解析器1.0.5将长表块定位改为稳定章节／块身份；完整单元格锚仍在冻结原文件并与本地投影严格核对，单个异常仍指向具体书签。旧解析器候选保持不可变，不重新解释。
- Markdown 真实路径：R1导出后产生R2本地并行修改，再只采纳外部 Abstract，保留 Introduction 的本地冲突文本、Methods同期修改及未选 Related research。正式R3为 `rrev_72QVWAZDPDNFCW8C0SSNR4MN04`，receipt `rrcp_2TAZ9GE80DPH2R3YE71YRQTYYM`；实际桌面退出重开后保持。证据 `.tmp/agent-cycle/manuscript-reflow-acceptance-20261023/desktop-reflow-2026-10-23T14-32-20-034Z/report.json`。
- DOCX 真实路径：Word16.0在独立副本修改正文和普通表格2.5→3.5，保存关闭重开，492个书签完整、原导出文件摘要不变；Word检查点为同验收区域 `desktop-reflow-2026-10-24T07-25-44-758Z/word-edit-report.json`。Sestina先将本地正文修改采纳为R4，再从R3导出基线比较 Word 候选，仅选表格，经Review采纳为R5 `rrev_159JDCW5AC7BCC1GDB7S43B6Y6`／`rrcp_7EJKGY6XZ48J641PJEVYTHXD4J`。段落逐字保留R4本地文本，表格逐格仅改变选定单元格，bindingStatus和updateStatus均为needs_calibration。仍是稿件 `rman_0NK32N9FFYK7GS8GN4CKNK8SBF`／artifact `rart_27ZCG6979GQDVF6J0B2TCR92CF`。
- 丢失／重复书签真实桌面候选均明确进入未映射／待处理，正式头保持R5，不按位置覆盖。采纳及负例诊断见同区域 `desktop-reflow-2026-10-24T07-43-43-194Z/report.json`；此记录尾部包含验收脚本误要求零映射负例显示三列的失败，不能单独作为最终全项通过记录。正文转义、校准文案与负例列标题的验收断言已按实际契约修正，未修改产品语义或降低来源核验。
- 12个直接相关测试文件共72项有效定向验证：Kernel及既有稿件27、格式19、ZIP4、API／快照／导出16、交接／投影／Markdown包装6。格式19项日志 `.tmp/manuscript-docx-long-table-format-final.log`；长表schema校验先复现invalid_record再修复。Core、Research、Application／ports、Research Room client／server、Desktop、agent-cycle类型检查及修改文件lint通过；当前最终Core类型、桌面驱动语法与lint也通过。未重跑已有效且未受影响的历史验证。
- 新增回流UI已完成中英文×浅／深／高对比×1100／1440宽度12组合，覆盖200%文字、长文本与键盘，复用同验收区域2026-10-23的有效实屏证据。最终另外目视核对DOCX三方冲突、待校准、缺失／重复定位及中英文历史稿按钮。修正未映射长定位的换行后，真实重复锚候选在1100宽、200%（32px）下scrollWidth=clientWidth=1085；两种语言的继续写作按钮均实际键盘聚焦。检查前后项目数据库摘要相同，R5回执不变。
- 最终成功记录为 `.tmp/agent-cycle/manuscript-reflow-acceptance-20261023/desktop-reflow-2026-10-24T08-00-47-302Z/report.json`（passed=true，包含前述真实采纳／重开／导出及最终界面证据引用和独立文件核对结果）。R5已在独立桌面进程重开后再次导出：DOCX 220,454字节，SHA256 `b6daf700e841a49cbcc0f7c69cf67e1b88a450fda10ea46062d67e32c5b169cb`；PDF 631,904字节、16页，SHA256 `4d553d9b35acaa8086dddf7d8e26077c94a44ce7328f7ec55b99e9144eabfc19`。最终DOCX整表逐格等于所采纳表格；DOCX／PDF包含全部应保留标记、排除全部未选和未保存标记。受影响PDF第1、3页已渲染目视检查，中英文、表格、待校准和换行无缺字、重叠或裁切；未受影响页复用上一轮有效导出验证。
- 最新可运行桌面构建为 `apps/desktop/dist`，入口 `apps/desktop/dist/启动Sestina.cmd`，构建日志 `.tmp/manuscript-external-desktop-build.log`。独立合成项目为 `.tmp/agent-cycle/manuscript-reflow-acceptance-20261023/合成研究项目`；外改样例在其同级 `交付样例`。上一轮原合成项目保留，不重新执行分析；7个既有Run保持。
- 最高项目格式48保持。使用现有受管候选保存版本化JSON，无SQL变更或第二套合并／采纳权限。契约与输入边界见 [稿件格式46说明](../migrations/SCHEMA-046-MANUSCRIPT-WRITING-WORKFLOWS.md)。支持已映射正文块的段落／标题／列表及规则表格文字；复杂表、批注、未接受修订、公式、对象、图片替换和不安全结构变化保留为待处理，不宣称任意Office无损往返。Word只用于开发期验收，PDF仅导出。
- 受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` 原SHA256 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd` 保持，不修改、不暂存。其他已有改动和未跟踪资料保留；未运行全仓verify／verify:public／verify:platform，未制作安装器或推送发布。任务桌面、Word与验收进程已按启动句柄和命令行核对退出，13262端口无监听；清理本轮不再使用的专用profile，保留项目、构建、导出与必要证据，未影响其他应用或共享服务。

---
# 2026-10-23 W05／A10／ST-063 原生 DOCX、分页 PDF 与本地交接：历史记录

**本轮 A→B 两阶段已连续完成，Windows 本机定向验收通过。** 从实际 HEAD `e7a50729f317225ccea7f294b0f730c018572681`、格式48接续。本轮仅实现确切已采纳稿件的单向文件交付，最高格式保持48，不新增研究状态、分析运行、模型请求或 Office 导入回流。

- Kernel 从确切稿件采纳 receipt、正文、引用／来源及冻结图形生成统一导出投影。历史版本仍按原依赖合法读取；未保存编辑不参与导出。DOCX、静态打印内容和内容预览消费同一有序内容节点，保留作者解释、缺失、待校准及待复核状态。
- DOCX 使用固定 `docx` 9.7.1，生成原生段落、标题、列表、引文、代码段、真实表格、内嵌 PNG、可编辑图注／替代文本和来源附录。受限 Markdown 有界解析；不支持的语法原文保留并提示。A4 单栏、重复表头、页码、长标识换行及中西文字体已实现；未新增宏、远程模板、外链图或本机作者元数据。
- Electron 在临时隔离会话内打印静态内容，保留 sandbox、context isolation 和资源边界；拒绝远程／任意本机资源及活动脚本，等候字体与图片就绪，损坏／超限／取消／超时明确失败并释放窗口。PDF.js 展示实际冻结 PDF 字节；独立保存与 ZIP 使用相同生成结果，复用原子写入、重验和最终读回。
- 原交接包保持 Markdown、来源索引、说明及所引图形 SVG／PNG／规格／绘图数据；可选加入 DOCX／PDF，索引记录确切版本、生成器／版式、实际字节数与 SHA256。原始附件仍需用户明确选择。保存时异步重验期间发生的目标变化已补充拒绝检查。
- 9 个直接相关测试文件共29项通过（含新增的已生成提示语言切换回归）；Core、Application／ports、Research Room、Desktop 和 agent-cycle 类型检查及修改文件 lint 通过。实际桌面构建已完成，位置 `apps/desktop/dist`，日志 `.tmp/manuscript-documents-desktop-build.log`。未运行全仓 verify／verify:public／verify:platform，未制作安装器、推送或发布。
- 真实 Electron 打印检查发现并修复中西文字体探测误判：仅用全宽汉字比较字体宽度会拒绝本机可用字体，改为混合字符探测。含中英文文本、损坏 PNG、远程图片拒绝及加载期取消四项实际检查通过，4个任务打印窗口全部关闭，无外发。证据 `.tmp/agent-cycle/manuscript-pdf-pipeline-smoke-2026-10-23T10-10-24-065Z/report.json`；实际一页 PDF 已独立提取文字、渲染及目视核对。
- 长段落和60行表格通过真实界面编辑、保存及 Review 正常采纳到上一轮合成项目副本。保留项目 `.tmp/agent-cycle/windows-manuscript-documents-2026-10-23T09-51-47-491Z/合成研究项目`；稿件 `rman_0NK32N9FFYK7GS8GN4CKNK8SBF`，确切版本 `rrev_6A0708Z3Z9XA6CWPF93CF2PTP6`，Markdown SHA256 `9733ee3664993e61e5f37f41bff0ed01291a7139b7704bf6e3c9035d7d2f961e`，两项既有图形版本保持。后续验收复用此版本，不重复采纳或计算。
- 实际 built Research Room 已完成同一版本的独立 DOCX／PDF 保存、保存取消、目标路径失败保护、ZIP 解包及退出重开后再次导出。DOCX 为167,303字节，SHA256 `baee20de8be6784b80cca584ce4769fc2b97c6572da05fd3b2ea5740358a6be5`，跨次字节相同；PDF 为623,827字节、16页，重开后 SHA256 `447589d5e50b1ca32f6fcd235d83a549f6f61d783b0cff1253e846de8aaf4799`。两次 PDF 的16页提取文字及解码内容流均相同，元数据只有创建／修改时间不同，不承诺跨次 PDF 摘要相同。交接包13个文件、753,978字节，独立保存、解包文件与索引摘要一致，DOCX 两幅内嵌 PNG 等于原冻结字节。证据目录 `.tmp/agent-cycle/manuscript-documents-final-acceptance-2026-10-23-r5/document-export-2026-10-23T10-31-35-334Z`；其中原 `report.json` 保留随后 Word 工具失败的历史状态，不能单凭此记录宣称全项通过。
- 产品 PDF 已独立提取／渲染并逐页目视核对16页：中英文无缺字、裁切或重叠，图形与图注相邻、长段落完整、60行表跨6页且重复表头、长 URL／标识换行、来源状态可见。实际联调还修复 prepare 响应遗漏 `requestId` 导致严格解码拒绝的问题，新增拒绝缺失身份的回归断言。Word 16.0 已真实只读打开同一 DOCX 并渲染18页，553个段落、3张原生表、2幅内嵌图。18页已逐页检查；表头在长表页7–13每页存在。仅在副本中新增正文并编辑第61行第4列，保存重开后两标记保留、段落553→554，原 DOCX SHA256 不变。验收工具改用 Windows 原生 IDispatch 调用避免 PowerShell 的 Office 可选参数绑定问题，产品仍不依赖 Word。正式证据在同目录 `document-render-qa/word-final-helper-validation/word-render-report.json`；其新渲染与视觉检查用 PDF 的18页文字及解码内容流完全相同，只有创建／修改时间元数据不同。
- 新增格式选择、真实 PDF 页与保存区完成中英文 × 浅／深／高对比 × 1100／1440宽度的12组合、36张准确取景截图检查；200%文字无页面横向溢出，每组键盘完成1→2→1翻页，DOCX保存取消、PDF写入失败保护、关闭预览和生成期取消通过。证据为同验收区域 `document-export-2026-10-23T10-58-19-333Z/report.json`。后续发现已生成提示在切英文后保留中文，已改为随当前语言渲染且保留冻结文件，新增定向回归通过并完成最新桌面构建；最终真实语言切换检查通过：中文→英文提示即时变化，1100／1440宽度、200%文字均正常换行，冻结 previewHash、projectionHash 与完整文件清单保持不变，只成功生成一次；报告 `document-export-2026-10-23T11-15-09-982Z/report.json`。三次有效验收均无外发、无新增分析运行，7个既有 Run 身份保持。
- 已结束任务 Word／验证脚本与前述 Electron 进程，清理初次采纳、4次失败桌面尝试及原完整 r5 的专用 profile，保留合成项目、最终构建、导出文件、页图及诊断证据。最终语言检查实例 PID30580 已正常退出，其成功／失败尝试的专用 profile 与无用空目录已清理，其他任务打印／Word／脚本实例均已核对退出；未按名称或共享父进程清理任何不明服务。
- `tests/post-0.2/foundation/progressive-brief.test.ts` 原有 SHA256 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd` 保持，不修改、不暂存；既有未跟踪资料保持。格式支持契约更新在 [稿件格式46说明](../migrations/SCHEMA-046-MANUSCRIPT-WRITING-WORKFLOWS.md)，此次没有追加格式或迁移。

---

# 2026-10-23 W03／W05 可追溯科研图形、入稿与本地交接：历史记录

**本轮 A→B 两阶段已连续实现，Windows 本机定向验收通过。** 从实际 HEAD `5db0dc148c982cf071e1154bcb4689d7e255a230`、格式47接续，当前最高格式48。本记录仅关闭用户本轮授权的图形生成、正式采纳、入稿、选择性更新与本地交接范围，不将整个 W03、W05 或规划包标为完成。

- Results 入口新增描述性汇总点图：只消费确切核验通过的 Results 投影，支持均值／中位数、明确组别与顺序、原始精度和显示精度分离、标题／图注／替代文本／作者解释，以及默认关闭的均值 ±1 样本标准差。缺失组与同名字符串分开；零、null、全缺失、单值、未知单位、旧 v1 缺指标和范围溢出均保留明确含义。图中不增加统计推断，也不为绘图重读原始 CSV 复算或重跑 Python。
- 图形稳定身份、不可变草稿、正式版本与 receipt 沿用现有受管材料和 Review。图形采用现有 `analysis` 类别及严格 `managedMaterial.figure` 标记，不改写冻结的历史 SQL。图形 JSON 不进入通用原始材料或模型外发来源路径。规格、数值绑定、布局、来源投影及 SVG／PNG 字节一起冻结；重开和交接不重新生成历史资产。格式48仅推进兼容 ceiling，无 DDL，读取、迁移、备份／恢复和旧 writer 拒绝边界同步。见 [格式48契约](../migrations/SCHEMA-048-SCIENTIFIC-FIGURES.md)。
- PNG 使用与 SVG 相同的布局及固定导出样式，渲染器固定 `@napi-rs/canvas` 0.1.100。最终渲染版本在 SVG 根元素冻结本机 CJK 字体，本机实际使用 Microsoft YaHei；此前初始渲染版本仍按原字节可读。原生组件按需加载，加载失败为 `render_failed / figure_renderer_unavailable`，字体缺失为 `figure_font_unavailable`，不阻断 Kernel 启动或冻结资产读取。SVG 保留矢量与文本；PNG 固定像素。限32组、标签192 UTF-8字节、精度0–12、最大1440×4096像素、SVG 768 KiB／PNG 1 MiB、文档2 MiB，超限明确拒绝。
- 现有稿件可插入确切已采纳图形、调整位置并按顺序编号。实际预览显示图像、图注、替代文本、来源与作者解释；图中数值核验不会给作者解释背书。选择性更新明确展示来源、方法／准备、数值及规格／图像变化，只替换选中图块，保留图注、替代文本、作者解释和未选块。新来源仅提示复核；被遗忘来源、损坏资产、跨项目或核验失败不能通过缓存图复用。
- 本地交接的文件契约补齐 `utf8/text` 与 `base64/base64`，字节数和 SHA256 均针对实际解码字节；旧文本契约继续可读。交接包包含确切稿件、来源索引、说明，以及引用图的 SVG、PNG、spec.json 和 plot-data.json，Markdown 使用包内相对路径。导出前后重验、临时写入、原子替换、最终读回及失败恢复沿用同一机制；独立 SVG／PNG 导出绑定确切采纳版本。取消／失败不会改写原稿、旧图或原目标文件。
- 有效定向验证覆盖图形边界与同源渲染、原生加载失败隔离、来源与 Review 生命周期、真实数值绑定、稿件局部更新、二进制归档／保存、格式48升级／恢复及既有 Results 直接回归。受影响 Research、Core、Application／ports、Storage／research-store、Research Room、Desktop 和 agent-cycle 类型检查通过；本轮改动文件 lint、桌面驱动语法检查通过。旧失败日志保留为诊断历史；最终 Kernel 文件 lint 以最后直接执行的 exit 0 为准，较早 `figures-kernel-final-lint.log` 含已修复错误，不能当作最终结果。
- 真实 built Research Room 复用 `.tmp/agent-cycle/windows-figures/同一合成研究项目`（由上一轮原项目复制，原件保留）及两次已核验真实 Python Run：`run_d314efcd-26c7-4313-89bc-8275175881df`、`run_4387cfca-0c4d-4d85-a0d9-baac486fa8b8`。均值图和中位数图经正式 Review 采纳并进入原稿；外观修改复用原计算；更换来源后只更新均值图，B组有效值数1→2、样本标准差null→0，未选中位数图及所有未选块逐块不变。图形移位及编号也在实际界面验证。新增分析执行0、真实外部模型调用0，既有7个 Run 身份保持。
- 最终稿件仍为 `rman_0NK32N9FFYK7GS8GN4CKNK8SBF`，经既有 Review 采纳为 `rrev_7S9PDQWJYQFZ09Z0Z5HMV2PJMP`。实际交接包 `.tmp/agent-cycle/windows-figures/含科研图形的研究稿件交接包.zip` 共175,915字节，SHA256 `144019b0fa1a1cd24d8b0249a73e12216d3efe0f684893a447d1d579710378d8`。实际解包恰有11个文件，包含2幅图的8个资产／追溯文件及3个稿件文件；原始附件选择为0。相对引用、规格、绘图数据、来源索引及每个文件摘要／字节数均一致，SVG／PNG 在项目外独立窗口实际打开并目视核对。
- 图形编辑、稿件预览和交接三状态 × 中英文 × 浅／深／高对比 × 1100／1440宽度，共36个去重组合检查200%文字、长内容和键盘。绘图数值表局部横向滚动及方向键有效，文档无横向溢出；代表画面已目视核对。补充真实图形区域截图，避免滚动后的旧帧被误作预览证据。退出重开后同一正式稿件及7个新旧采纳图形版本逐字节保持；最终构建同规格预览的 SVG／PNG 与冻结资产完全相同。证据位于该目录 `report.json`、实际图像、解包目录与截图；Renderer 错误0。
- 可运行桌面构建为 `apps/desktop/dist`，仓库内运行 `pnpm --filter @sestina/desktop start`。最终构建日志 `.tmp/figures-desktop-delivery-build.log`，复用已有 Pi／Node／Python 快照；既有 chunk体积与 CJS import.meta 警告保留。本轮未执行全仓 verify、verify:public 或 verify:platform，未制作安装器、Office 导出、推送、公开发布或开展多平台验收。独立重跑整项研究未被交接包证明，科学解释仍由研究者判断。
- 受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA256 保持 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，不修改、不暂存；其他原有未跟踪资料保留。构建、合成项目、真实导出、截图与验收记录留在本机，不提交生成状态。
- 收尾已按验收驱动记录的 PID、命令行及专用 profile 核对进程，任务桌面／测试进程均已结束，最后调试端口11156无监听。已复用为其他服务的历史 PID 不属于本轮清理对象，未终止共享 MCP 或其他任务进程；只移除本轮无用临时辅助文件，保留构建与验收证据。

---

# 2026-10-22 W03／ST-025 数据准备与描述统计扩展：历史记录

**本轮 A→B 两阶段已连续实现，定向验收通过。** 从实际 HEAD `22530a955ecfc3ea0a0d0b221abcfd1b53f913e6`、最高格式46接续，当前最高格式47。本轮关闭用户授权的数据预览、受控准备、版本化描述统计及既有 Results／W04／稿件／本地交接局部闭环，不扩展为整个 W03／ST-025 完成或发行验收。

- 已实现：确切受管 CSV／JSON 版本的完整扫描与有界预览、实际字段映射、显式无分组／无主体、独立的含义／单位／观察单位／样本单位、按字段缺失标记、严格转换、明确重复规则、可核对样本流与原始数据记录定位。准备确认绑定源版本、原始摘要、解析器、完整规则和准备快照，并在创建／授权／执行前复核。
- `descriptive-statistics/1.0.0` 保持原解释；新 `2.0.0` 增加 minimum／maximum／median／sampleStandardDeviation，缺失和不可定义值分开。新统计经真实隔离 Python 输出并独立核验；仅 v2 样本标准差具有明确的浮点舍入允许范围。新 Results 准备承诺、缺失分组身份、单位和数值绑定已接入 W04、稿件 Methods 与交接索引。详见 [格式47契约](../migrations/SCHEMA-047-ANALYSIS-PREPARATION-STATISTICS.md)。
- 新 v2 数值实现使用有界中位数平均与锚定、缩放、补偿的两遍样本标准差，涵盖极小有限值、相邻次正规数和常数。旧 v1 计算／严格输出检查不变。历史 v2 Run 只额外识别本轮已实际执行的确定性旧生成器摘要，仍须真实清单、代码与输出一致；新执行只生成当前代码。W04 对照使用已核验的实际执行代码摘要，不把当前重新生成的代码冒充旧 Run 代码。其用户复现容差与执行输出核验误差独立。
- W04 可将所选完成 Run 的确切分析设置载入待确认合同，显示完整设置并由用户保存新版本；保留源版本／定位、准备、后端及字典。此操作不执行、不批准或采纳研究。已有稿件、作者解释和未选内容不随新规则自动替换。
- 有效定向证据：方法／边界15项、v2 执行核验3项、准备与批准绑定1项、格式47升级／恢复1项；Results／W04／稿件／交接直接回归20项，并对最终历史代码读取与 W04 实际代码身份分别补测通过（2项／4项）；Renderer最终12项通过。提交前补齐 v1非零汇总却空分组的拒绝回归，先红后绿，Results文件最终6项通过；只为 v2无分组豁免分组汇总，v1严格性保留，最终桌面构建已纳入该修正。旧分析 Job 的11项受限环境常规用例通过，其2项 Windows 原生回归在获准本机执行后通过；新 v2 真实 Windows Python 两项用例通过，覆盖常规分组与极小有限数边界。受影响包／agent-cycle 类型检查及全部本轮 TS／TSX strict lint通过，桌面驱动语法与标准 JS lint通过。有效日志包括 `.tmp/preparation-native-finite-boundaries.log`、`preparation-existing-native.log`、`preparation-outbound-compatibility.log`、`preparation-historical-code-compatibility.log`、`preparation-w04-executed-code.log`；较早失败日志保留为诊断历史。
- 最终可运行桌面构建入口 `apps/desktop/dist`，仓库内运行 `pnpm --filter @sestina/desktop start`；复用 Pi0.99.1／Node24.13.0 与既有 Python 快照，成功构建日志 `.tmp/preparation-desktop-delivery-build.log`。既有 chunk体积与 CJS import.meta 警告保留。
- 同一合成项目 `.tmp/agent-cycle/new/windows-preparation-Z5l5cJ/同一合成研究项目` 已实际经过材料注册、预览、准备确认、可信批准及两个真实隔离 Python Run。第一 Run `run_d314efcd-26c7-4313-89bc-8275175881df` 选择按主体／分组／数值组合保留首条：7输入、5保留、2排除、4有效、1缺失，sum=5.25、mean=1.3125、minimum=-2、maximum=3.25、median=2、sampleStandardDeviation=2.3217719526258387。修改为保留全部后，第二 Run `run_4387cfca-0c4d-4d85-a0d9-baac486fa8b8` 为7输入、7保留、0排除、5有效、2缺失，sum=7.75、mean=1.55、median=2.5、sampleStandardDeviation=2.079663434308542；原始版本／摘要相同，准备确认与快照不同。原 CSV 读回 SHA256 为 `0a87ac6b43c05dc0f9fbb927acfd0cb6a0f323f8d229ff8ef95afdd268cc6825`，保持不变。
- 正式 Results 通过既有 Pi 真实工具链读取实际分析输出、Review 采纳并选择性更新。只更新选中的总体表，median由2变2.5，作者解释与未选内容保持。W04 新增 median映射并实际比较第一 Run 的2与论文目标2.0，绝对容差0，结果 `within_tolerance`。首版未采纳稿件草稿及身份保留；最终稿件 `rman_0NK32N9FFYK7GS8GN4CKNK8SBF` 经 Review 正式采纳为 `rrev_69SSD7JCS9XK5NCZVSX0XG6KH1`，Methods、数值绑定和来源索引包含确切 v2 方法、准备与原始输入关系。
- 实际交接文件 `.tmp/agent-cycle/new/windows-preparation-Z5l5cJ/研究稿件交接包.zip` 共11,406字节，SHA256 `fab07745822c326e905befab2dd128dc64cfc8ff865ccc9aa13463dc8664c7fc`。读回解包恰有 `研究稿件.md`、`来源与运行索引.json`、`交接说明.md`；准备承诺与第二 Run完全一致，实际输入摘要与准备快照分别记录，未选择原始附件因而未复制。退出重开同一项目后正式稿件、作者文字及来源关系保持。
- built Research Room共72个去重视图组合：数据源预览、准备确认、Results、W04对照、稿件、交接六状态 × 中英文 × 浅／深／高对比 × 1100／1440宽度，均检查200%文字，并检查长内容与键盘；W04与Results表格局部横向滚动有效。代表截图已目视复核。最终 `report.json` 为 `passed=true, stage=desktop-acceptance-complete, reopened=true`，Renderer错误0，真实外部模型请求0。合成写作服务只检验工具／绑定流程，不证明模型科研质量；较早两次合成夹具断言失败及未知／预算耗尽写作尝试保留，不重放未知执行，不为显示检查重算已完成分析。
- 受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` 原有 SHA256保持 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，不修改、不暂存。其他原有资料保持。未运行全仓 verify／verify:public／verify:platform，未制作安装器、推送或公开发布。

---

# 2026-10-19 W05／ST-030／ST-063 研究稿件与本地交接：历史记录

**本轮 A→B 两个局部阶段已连续实现，真实 built Research Room 验收通过。** 从实际 HEAD `0ebd654`、最高格式45接续，复用研究设计、文献矩阵／综述、Results、意见处置和论文结果复现；定向采用执行包 W05、ST-030、ST-063 与 ST-034 的来源一致性约束。最高格式现为46。本记录仅关闭此次组稿与选择性本地交接范围，不关闭整个 W05／ST-030／ST-063，不恢复历史公共门、多平台或发布验收。

## 实际入口与完成行为

- 项目导航新增 **「研究稿件」**。用户选择确切已采纳 Brief／设计、综述、Results、可选复现报告，或建立无数值分析的理论／解释性稿件。章节与内容块有稳定身份，可编辑、增删章节、改名和排序；稿件语言与界面语言分开，本稿术语对照不会成为全局偏好。没有的材料明确待补，W06修订凭据只保存在正文之外。
- 复用已有综述原文、精确引文、访问范围与定位；Results保留真实 ResultsSourceRef、数值字段、分组、样本口径、方法和运行关系。Methods 的已采纳计划不会变成执行事实，作者主张、模型候选、假设和复现报告身份分别保留。参考文献按稳定来源身份汇总，在作者调整的引用章节位置呈现；缺失作者、年份、题名与 DOI 均保持缺失。
- 人工编辑、保存与采纳不要求模型连接。所选章节候选走原 Run、固定 Windows Pi、Grant、预算、受限读取与候选保存；目标块与只读正文上下文分别冻结。摘要任务必须选择本稿已有正文，空占位与未执行计划不能单独作为发现依据。模型数值 token 由已有绑定确定性填入；未绑定数值、作者修改绑定语境保留文字并待校准。表达修订仍需用户复核，不宣称自动证明语义等价。
- 首次经 Review、原生可信确认和 receipt 注册 `manuscript`，后续对同一 artifact 使用 `append_revision`。候选载入、作者编辑与正式版本隔离；重复准备／载入不覆盖作者新稿、不重复正式 revision，准备中断可继续原 Review。普通 JSON 导入不能伪造 `manuscript:` 快照、采纳或执行身份。
- 来源变化只列出直接依赖块及沿精确正文关系派生的摘要／讨论。用户查看差异并勾选更新；未选块、作者解释和历史来源保留。新的 canonical Results 继承真实绑定状态，上游待校准不能被组稿漂白。原文换版只有同句唯一定位时可选择重定位，`citationRemaps` 保留原综述与原引文关系；旧访问范围保留在旧引用记录，新版未被原综述读取时标为 unknown。无法安全对应的内容只提示复核，不假造更新。
- **已采纳稿件的本地交接** 从用户选择的确切 revision 生成冻结预览。必需关系索引包括来源版本／定位、正文位置、数值绑定、真实 Run／作业／产物及必要派生祖先；发现依赖不自动复制原件。用户另选既有代码、Notebook、清单或原复现包，包内采用相对路径，记录缺失、未知、历史版本、未包含与不能独立重跑的条件。
- 桌面保存生成 ZIP，至少含 `研究稿件.md`、`来源与运行索引.json`、`交接说明.md`。预览、保存选择后及发布文件前重验同一内容；路径穿越、设备名、重名、未选文件和活动 `.sestina` 目标拒绝。临时文件完整写入、读回解包核对后才替换目标，再读取最终文件确认摘要；取消／失败不修改正式稿件和原产物。
- 追加无 DDL 格式46，冻结026–045，读取、迁移、备份／恢复与旧 writer ceiling 同步。见 [SCHEMA-046-MANUSCRIPT-WRITING-WORKFLOWS](../migrations/SCHEMA-046-MANUSCRIPT-WRITING-WORKFLOWS.md)。Kernel 拥有研究规则，Renderer 使用 typed API，公共 MCP 保持只读；没有新增研究真相账本、Office 引擎或外发发送。

## 有效定向验证

- 新关键行为先以定向失败证明缺口后修复。当前10个定向测试文件共23项通过，涵盖稿件核心、原文换版映射、候选范围、引用／绑定、正式版本、归档／实际保存、typed API、格式46迁移与直接关联文献／复现回归。Results workflow另2项通过，复用真实分析验证历史精确读取、选择更新、上游错误数字不漂白，以及作者手改数字后恢复确切 canonical 文本；未重复执行贯穿项目的成功分析。摘要范围补充红／绿验证覆盖空正文拒绝与所选理论正文可用。
- 固定 Windows Pi 真实集成1项通过：本地合成服务经实际 `read_source`、`save_candidate` 回写，重开后作者编辑，经 Review receipt采纳，再校验交接索引的派生来源关系。明确选择原始附件时，索引的包含状态与包内实际路径一致。另有稿件预览3项及既有导航定向测试通过。Core、Application／ports、Research Room、Desktop与 agent-cycle 类型检查和受影响 TS／TSX strict lint通过；窗口脚本标准 JS lint／语法检查通过。
- 同一实际桌面项目贯穿：`.tmp/agent-cycle/windows-manuscript-SH89vG/合成研究稿件交接`。复用此前两个成功分析；实际界面采纳合成原文，走原证据矩阵与综述链，再选择旧 Results、编辑长作者文字、重排章节。稿件写作 Run `run_8321687b-be1d-4516-9eb5-f9bee28776f9` 实际读取所选 Results 并保存候选；没有向数据库注入最终结果。该贯穿项目新增 Python 执行0、真实外部模型调用0，合成响应不证明科研语义质量。
- 首次正式稿件 `rrev_76V25SH9MZA5H039MMK9RYB2FV`；更新后同一 artifact追加 `rrev_07W0YG9TZNNG7086CRP9J3KSNH`。引文能打开确切原文，数值能回到实际 Run／作业；作者文字和未选历史依据保留。交接明确选择前一个 revision 和一个 `analysis.ipynb` 附件，实际 ZIP 恰有四个文件；文件名、UTF-8字节数、SHA256、冻结 revision、引文和运行关系读回一致，索引无个人绝对路径。Notebook 被明确记录为附件，不因关联某运行就声称它已执行。
- 实窗检查编辑、完整预览、交接三状态×中英文×浅／深／高对比×1100／1440宽度，共36个视口，均含200%文字。修复交接摘要长标识换行与字号增大后的局部布局；表格可局部横向滚动，方向键实际可用，文档无横向溢出。原生截图等待真实绘制后捕获，代表画面已目视核对。退出重开保持稿件摘要、作者文字、绑定与待复核事项；最终 `report.json` 为 `passed=true, stage=complete, reopened=true, tableKeyboardChecked=true`，renderer errors为空。
- 有效日志：`.tmp/manuscript-delivery-targeted-tests.log`、`manuscript-results-selective-update-final.log`、`manuscript-selected-original-pi.log`、`manuscript-final-provenance-tests.log`、`manuscript-abstract-scope-green.log`、`manuscript-cycle-types-delivery.log`、`manuscript-all-changed-lint-final.log`、`manuscript-adoption-bridge-lint.log`、`manuscript-window-lint-final.log`、`manuscript-window-delivery.log`、`manuscript-window-final-keyboard.log`、`manuscript-window-visual-delivery.log`。初期旧状态名、定位器和截图绘制等待问题保留在诊断历史中，不算产品成功证据；已完成 Run 未被重放。

## 交付位置与边界

- 可运行构建：`apps/desktop/dist`，最终日志 `.tmp/manuscript-desktop-delivery-build.log`；仓库中运行 `pnpm --filter @sestina/desktop start`。复用固定 Pi／Node 与既有 `.tmp/windows-execution/python`，未制作安装器。原有 CJS import.meta 与前端 chunk 体积警告保留，最终构建在真实窗口启动并重读保存结果。
- 实际交接包：`.tmp/agent-cycle/windows-manuscript-SH89vG/研究稿件交接包.zip`，同目录保留从包内读出的 `研究稿件.md`。合成项目、数据库、截图、日志、构建和参考资料不提交；只提交本轮源码、必要契约、定向测试及本状态。
- 本轮局部范围没有已知阻断项。交接限 Markdown／JSON 与受支持的既有文本研究附件；包的独立重跑条件未确立，未知来源元数据与科学解释仍保持未知。不支持或承诺本轮 DOCX／PDF／PPTX。未运行 `pnpm verify`、`verify:public`、`verify:platform`，未上传、推送、公开发布或进行多平台验收。
- 受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA256保持 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，不修改、不暂存；其他既有改动和未跟踪资料保留。

---

# 2026-10-18 W04／ST-029 论文结果复现：历史记录

**本轮 A→B 局部闭环连续完成，真实 built Research Room 验收通过；交付源码、可运行桌面构建及本地提交。** 从实际 HEAD `841c02b`、最高格式44接续，按本轮授权定向使用执行包 W04、ST-029、W03 和 A11。最高格式现为45。本记录只关闭此次目标登记、既有分析执行、确定性比较、兼容补丁与复现说明的局部范围，不关闭整个 W04／ST-029 或规划包，不恢复历史公共门、多平台或发布验收。

## 实际入口与完成行为

- 项目导航新增 **「论文结果复现」**。每个目标绑定已采纳论文的确切版本、片段、UTF-16位置和原文，保留人工页／表／行列定位、指标定义、分组样本口径、原报告文本、可计算值、单位、精度、数据／代码需求和缺失项。未知保持未知，定性／证明目标可登记但不纳入数值成功分母。原数据、重建数据和合成演示分开声明，不把用户声明当作系统查证。
- 用户明确填写有依据的绝对、相对、组合或区间规则；无默认容差，近零阈值、组合 AND／OR、端点和单位换算均显式保存。目标、映射、容差和代码变更追加不可变合同。事前绑定与事后对照分别标记，旧报告继续使用其冻结标准。未保存目标不会改写旧对照，未保存说明不能被误作已采纳版本。
- 目标合同只准备已有分析入口，数据版本、方法／字典、代码或选中的 Notebook 可见单元进入原 Run、Grant、可信批准、执行清单和预算。默认重复动作返回原 Run，明确再次运行才新建代次；新启动前拒绝过期合同与变化输入。缺资料目标可等待，未知执行保留 uncertain，不重放。没有新增模型调用、隔离后端、通用依赖安装或统计框架。
- 实际数值通过既有 ResultsSourceRef 核验运行、作业、批准、输入、方法、Manifest、产物及摘要。显示原值／换算值、绝对差／相对差、单位口径、规则依据和判断；null、映射不明、单位不明、部分产物、缺资料及失败／未知均不计为符合。科学解释始终未确立。来源新版仅提示依赖它的目标复核，保留旧引用和执行事实。
- 兼容补丁保留完整原代码、候选代码、摘要、完整替换差异、修改原因和作者的含义说明；重新走原批准与真实执行。没有已核验产物时不称为已执行代码，不用数值一致证明语义等价。
- 复现说明分开保存确定性比较和作者解释、局限、未完成项及再运行条件。经既有 Review、可信确认、`register_material` 和 receipt 采纳确切 Markdown；准备中断重试继续原 Review。默认导出 Markdown 和机器可读目标／比较清单，包含所选引文、冻结合同和明确提供的代码／补丁；勾选后才附带该实际运行原有 `reproduction.json`，保持原字节，不加入完整论文、聊天或凭证。
- 追加无 DDL 格式45，冻结026–044，升级、读取、备份／恢复及旧 writer ceiling 同步；见 [SCHEMA-045-PAPER-RESULT-REPRODUCTION](../migrations/SCHEMA-045-PAPER-RESULT-REPRODUCTION.md)。沿用受管材料与 Run 记录，普通导入不能伪造 `reproduction:` 服务快照，公共 MCP 保持只读。

## 有效定向验证

- 本次新增局部测试共10项：规则4、Core3、API／空项目2、格式45迁移恢复1；直接关联的 Results runtime／bindings 与 workflow UI 共11项通过，未变化的有效检查复用。覆盖近零、负值／非有限容差、区间边界、null、部分产物、显式换算、旧合同不变、请求身份、伪来源拒绝、源版本变化、未知执行不重放、报告采纳／导出、作者版本隔离及准备中断恢复。
- 实际失败先定位再修复：复现API分支不可达；普通工作流投影携带 `undefined` 可选字段导致桌面结果页解码失败；报告准备中断后的原 Review 未继续；200%文字表格过度折行。新行为和上述关联修复分别有定向回归或实窗证据，没有削弱断言。Core／Application及其依赖、Research Room客户端和 agent-cycle 类型检查、受影响 TS／TSX strict lint、窗口脚本标准 JS lint／语法检查通过。
- 同一真实桌面项目贯穿：`.tmp/agent-cycle/windows-reproduction-1JurCJ/合成论文结果复现`。原生选择合成论文与含6条记录的数据，经 Review采纳材料；登记均值9、总和35及缺第二年资料三目标。可信批准后在既有 Windows LPAC 中真实执行 Python，实际均值9／总和36，比较结果为符合1、超差1、未比较1；去重1、缺失值1，执行覆盖6/6。另一独立目标组保持等待，无运行。
- 基线 Run `run_4c44f582-9c8a-4fe0-b54c-c6952d18f7b8`；保留含合成旧依赖的原代码、移除其未使用导入后的补丁 Run `run_aa039998-a949-459f-bafa-811ee1b85674`。两次均实际批准／执行、保存比较说明并正式采纳。累计真实隔离 Python作业2，外部模型请求0；原代码是保留的合成兼容场景，不声称执行过原失败代码。未向数据库注入最终结果。
- 实窗覆盖目标、对照、报告三状态×中英文×浅／深／高对比×1100／1440宽度，共36个视口检查；含长内容、键盘和200%文字。表格改为局部横向滚动，数字不拆行，方向键可查看全部列；代表截图已目视核对。最终构建另验证未保存目标／说明隔离、三份导出摘要及退出重开，任务数保持2，旧报告和已采纳版本可重新核验。最终 `report.json` 为 `passed=true, stage=complete, reopened=true, frozenComparisonChecked=true`，renderer errors为空。
- 有效日志：`.tmp/reproduction-final-tests.log`（早期8项，后续增补以以下文件为准）、`reproduction-empty-project.log`、`reproduction-review-recovery-green.log`、`reproduction-related-tests.log`、`reproduction-types-delivery.log`、`reproduction-all-changed-lint.log`、`reproduction-window-driver-lint-final.log`、`reproduction-window-display-final.log`、`reproduction-window-delivery.log`。初期驱动等待／语言切换问题保留为历史失败，不算产品通过证据；已成功的真实作业没有重跑。

## 交付位置与边界

- 最终构建 `apps/desktop/dist`，日志 `.tmp/reproduction-desktop-delivery-build.log`；仓库内运行 `pnpm --filter @sestina/desktop start`。复用已准备的固定 Pi／Node 与 `.tmp/windows-execution/python`，未制作安装器。已有 CJS import.meta 和前端 chunk体积警告保留，最终构建已在真实窗口运行。
- 合成项目上级目录保留实际导出的 `论文结果复现说明.md`、`目标与比较清单.json` 和 `reproduction.json`。本地合成库、日志、截图与构建不提交源码；只提交本轮代码、定向测试、本状态和格式契约。
- 本次局部闭环无已知阻断项。统计语义仍限既有 `descriptive-statistics/1.0.0`；没有证明真实论文可复现、科研解释成立、任意依赖／方法可运行或整个 W04完成。未运行 `pnpm verify`、`verify:public`、`verify:platform`，未推送、发布或进行多平台验收。
- 受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA256保持 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，不修改、不暂存；其他既有修改和未跟踪资料保留。

---

# 2026-10-18 W01 研究设计候选、Brief 采纳与实际任务关联：历史记录

**本轮 A→B 局部闭环已连续实现，真实 built Research Room 验收通过，交付源码、桌面构建及本地提交。** 从实际 HEAD `4fe8cea`、最高格式43接续；定向读取根目录执行包中的 W01、ST-023 及直接依赖，按本轮用户授权完成两个阶段，不恢复历史公共门、全仓或多平台验收。最高项目格式现为44。本记录只说明当前局部行为，不关闭整个 W01、ST-023 或规划包。

## 实际入口与完成行为

- **研究任务／Brief 所在项目导航 →「选题与研究设计」**。复用已确认研究问题和 Brief；用户明确选择本地材料的确切 revision，保留原始目标与补充设定。没有材料也能独立保存、编辑理论／解释性设计和待补证项，不强制 CSV、统计方法或伪造文献调查。对象、分析单位、主张、支持／反驳／限制条件、材料需求、方法条件、步骤、产物、替代解释、风险、未知和非目标均有结构字段。
- 来源事实、用户设定、模型建议、待检验假设分别显示。引用绑定实际 sourceKey、revision、片段、UTF-16 位置和原文，可回到准确来源。候选和作者编辑稿沿用既有受管材料生命周期保存；可选择另一已保存候选对照当前编辑稿的问题、主张、方法、材料、风险、步骤和来源版本，不自动选定方向。未选候选和完整作者文字保留。
- `design_draft` 接入已有 Run、固定 Windows 独立 Pi0.99.1、Grant、预算和 `read_source`／`save_candidate`。问题、目标、用户设定、Brief 和所选上下文先进入外发确认及既有可信范围授权；无材料例外只适用于设计草拟，其他工作流原校验不放宽。服务器以获批材料及实际工具读取核验候选；模型不得接受设计、改写正式 Brief 或自行换题。
- Kernel 生成对当前 Brief 的完整修改预览。新项目使用现有 Brief 初始化，同方向完善使用 `patch_brief`，改题必须明确确认 `formal_direction_change`；可选补充 `changes` 与新问题在同一 Review、可信确认、事务和 receipt 提交。保留未涉及的既有决定、边界和原章节状态；超长内容明确拒绝，不静默截断。只有匹配的真实已提交 Review／receipt 能形成采纳身份，普通 JSON 导入不能伪造。重复载入同一模型候选返回作者当前 tip，不回滚作者编辑。
- 已采纳设计按步骤显示目的、输入、前置条件、产物和直接依赖，区分可准备、缺材料、待用户判断、等待前置步骤、不支持和过期。准备动作只预填已有筛选、证据矩阵、核查或分析入口，不创建任务。设计绑定的材料、规则和方法显示为冻结输入，需要修改时返回设计；用户确认、外发选择、预算和实际批准继续使用任务原入口。
- 实际 Run 在服务端核验设计候选／作者稿摘要、采纳 receipt、精确 Brief 版本／摘要、步骤摘要及请求身份；复用 AgentContextScope 冻结实际 Brief aggregate。重复创建同一请求返回同一 Run，明确「再次执行此步骤」才产生新代次。待启动输入变更会拒绝创建；已批准的历史 Run 不因当前 Brief 或材料变化而换用另一份依据。提交已成功而便捷采纳回调丢失时，仅由匹配 Review、receipt 和原提案恢复，后续 Brief 编辑也不替换旧 Run 的实际上下文。
- 设计步骤显示真实任务状态与结果入口，草稿、授权、运行、待用户、未知、失败和完成分别来自实际记录。新材料只标记依赖它的步骤；缺资料步骤继续等待，旧结果与作者文字保留，不自动重跑或重放未知请求。执行成功仅说明相应任务执行完成，不表示研究问题已获科学解决。
- 追加无 DDL 格式44，冻结026–043不改，沿用既有受管候选及 Run／Grant／Attempt，不新增正式研究方案库。升级、读取、恢复及旧 writer ceiling 同步；契约见 [SCHEMA-044-RESEARCH-DESIGN-PROVENANCE](../migrations/SCHEMA-044-RESEARCH-DESIGN-PROVENANCE.md)。公共 MCP 保持只读。

## 有效定向验证

- 关键行为先失败再修复：无材料设计契约、保留命名空间、格式44、来源读取与保存、初始化预览 null、候选重复载入、正式改题与 receipt 权威、精确上下文恢复、局部依赖变化、以及实际窗口200%文字溢出均有定向证据。理论方案、完整 Brief 复用、伪 receipt 拒绝、过期创建拒绝、一个可准备与一个缺材料步骤共存、显式新代次和普通重复创建通过。
- 研究设计解析6项、Core设计4项、真实 ToolBroker 设计保存和来源／运行关联测试、格式43→44／旧账本保持／备份恢复／旧 writer 拒写、保留命名空间、typed API／DTO／路由及本地合成协议夹具通过。直接受影响的筛选、文献、论断、Results、意见结果读取和上下文隐私回归通过。已有工作流权限测试暴露无 workflow 时可申请 `read_result` 的漏洞，已收紧并通过原断言，未放宽其他读取组合。
- Core、Application／ports、Research、Storage／research-store、Research Room 服务端／客户端及 agent-cycle 类型检查通过；受影响 TS／TSX 的 strict lint 通过。窗口脚本通过标准 JS 规则零警告及语法检查。有效局部日志包括 `.tmp/designs-related-regressions.log`、`.tmp/designs-result-reader-regression.log`、`.tmp/designs-synthetic-blank-red.log`／`-green.log` 和 `.tmp/designs-window-driver-lint.log`；未变化的有效检查复用，不扩大到全仓。
- **同一真实桌面项目贯穿 A→B：** `.tmp/agent-cycle/windows-pi-designs-eJzLnr/合成选题与研究设计`。先无材料保存并经 Review 初始化理论 Brief，再选定真实受管合成文本，通过固定独立 Pi 实际读取、保存设计候选，编辑长主张和未知、比较候选、返回精确引文、完整预览并正式采纳第二版 Brief。随后在原筛选入口独立确认规则、材料和 Brief 外发，可信批准并实际完成筛选；第二年数据分析始终为等待材料。任务／结果往返、材料追加版本后的局部待复核和退出重开均通过。
- 最终设计 Run `run_2d01c51e-7407-4dff-9844-eda92ac63a4d`、实际成功筛选 Run `run_6919ed58-ba88-451b-b1c7-891f394698cf`；累计本地协议请求12，设计与筛选均有真实 `read_source` 和 `save_candidate`。真实外部模型调用0，新增 Python 执行0，未向数据库注入最终结果。测试驱动的初始授权等待、旧配置提示竞态及定位错误保留为历史；旧未授权草稿原身份保留，通过界面明确新代次，不重放未知请求。合成链路仅证明工程行为，不证明科研语义质量。
- 无材料编辑、模型候选编辑、完整 Brief 预览、候选对照、步骤／结果、依赖变化六组受影响状态均经过中英文×浅／深／高对比实窗检查，包含长文字、键盘焦点和200%文字。最终补测记录实际内容宽度1078／1218与根文字32px；侧栏保留时发现的长标识和控件溢出已用设计页定点换行修复，实际窗口无文档横向溢出，代表 capturePage 图像已目视检查。显示核验复用已有结果，不重跑模型。最终 `report.json` 为 `passed=true, stage=complete`、`reopenAndIdempotencyChecked=true`、renderer errors为空；日志 `.tmp/designs-window-display-final.log`。

## 交付位置与真实边界

- 最终桌面构建退出0，日志 `.tmp/designs-desktop-delivery-build.log`，产物 `apps/desktop/dist`；在仓库执行 `pnpm --filter @sestina/desktop start` 启动。使用已有固定 Pi／Node 与 `.tmp/windows-execution/python`，未制作安装器；既有 CJS import.meta 和前端 chunk 体积警告保留。最终窗口闭环及重开使用该构建。
- 本轮没有已知阻断此局部闭环的剩余项。实际执行能力仍以既有工作流为界，未支持的方法只保存设计并显示执行条件未满足；未新增通用调度、检索／文献导入、Host、隔离后端、Team同步或科研质量结论。未运行 `pnpm verify`、`verify:public`、`verify:platform`，未推送或发布，不以局部通过替代历史公共门、多平台或整个 W01／ST-023 验收。
- 受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA256仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，不修改、不暂存；全部用户原有修改和资料保留。提交仅含本轮源码、定向测试、本状态与格式契约；合成库、日志、截图和构建不纳入源码提交。

---

# 2026-10-18 W06 本地单人意见处置、定点修订与逐条回复：历史记录

**A→B 两阶段已连续完成，源码、可运行桌面构建及本地提交交付；本轮局部验收通过。** 从实际 HEAD `f4a6722`、最高格式42接续，保留用户已有改动，按本轮授权定向使用 W06、W05、P01 及直接相关约束。最高项目格式现为43。此处仅记录 W06 的本地单人修订与回复增量，不关闭完整 Team 交接、整个 ST-031 或规划包；历史公共门、安装及多平台状态保持。

## 实际入口与完成的闭环

- 入口为 **研究任务 →「意见处理与逐条回复」**。先在「材料与来源」保存并经既有 Review 采纳 TXT／Markdown 稿件及意见材料；粘贴内容也走同一入口。选择确切已采纳稿件版本和一份意见材料，逐条选取原文，作者／日期可留未知，创建修订轮次。原文、来源片段、UTF-16 位置、拆分子项和未处理范围分别保留；可手动修正、拆分、合并与确认定位。Pi 提议不自动成为作者处置，冲突意见并列保留。
- 作者记录采纳、部分采纳、解释而不改、不同意／不适用、暂缓或待澄清及理由，分别查看候选、实际研究任务、已成功分析与已采纳修改。补证、核查、分析和 Results 只预填既有入口并建立明确关联，继续原批准与预算，不因意见文本自动执行。缺数据只阻断该项。单条意见与多处修改、多条意见与同处修改使用明确的 item／edit 关系。
- 对已确认且适用的表达修订，进入「为所选已确认意见打开定点修订」，编辑替换文字并查看完整差异；经 Review、可信确认、`append_revision` 和 receipt 保存同一 artifact 的新 revision。抽取直接需要的共享精确 UTF-8 修订能力，保留 BOM／CRLF／代理对、字节位置、重叠拒绝和过期保护；表达操作保护数字、否定、方法、样本和范围标记。受管 Results 数值及来源关系仍接回原流程，不伪造 claim_check 或把受管稿件降为普通文本。已提交但关联中断时，可按真实 receipt 恢复关联，不再追加 revision。
- 保存并正式采纳处置矩阵后，选择本次回复范围及实际依据，创建独立 `opinion_reply`。原意见、作者理由、确切稿件及所选证据／结果进入原 Run、Grant 和 Outbound Context；模型实际 `read_source`、`read_result` 后才能保存候选。历史结果复用 ResultsSourceRef 与受限投影，只增加明确允许的意见回复组合，其他 Run 读取权限不放宽；不发送原始数据、全部代码、聊天或 reproduction 包。
- 逐条回复可编辑、完整预览并经既有 Review 采纳为 Markdown。完成断言绑定服务器核验的 receipt、新 revision、修订后片段及真实作业结果，候选和 unknown 作业不能证明完成；分析执行成功不等于稿件修改采纳或整个父任务完成。自由文字和编辑后的完成断言保留为待校准，作者文字不丢弃，采纳回复不代表审稿人认可或科学结论成立。通过实际桌面保存对话框导出注册回复，同时提供矩阵 Markdown／JSON、实际修改索引及原材料导出。
- 稿件局部变化只标记相关回复；作者在当前同一 artifact 的已采纳后继版本中确认精确新位置，服务端保存 targetReviews 和历史变更复核关系。只为所选受影响回复建立新 Run，其他回复、作者文字和历史事实保留。意见新版通过明确对应关系保存 sourceUpdates；只有唯一、逐字相同且作者确认的条目保留处置，改写／新增／删除／歧义分别待确认，不靠相似度继承完成状态。
- 已完成回复候选支持同轮次后续仅回复编辑或再次保存后的载入：配置基线和传入草稿都须是当前受管快照祖先，选中意见的处置、位置、任务及证据必须与获批输入逐项一致。重复载入返回当前 tip，不回滚作者编辑或重复追加；依据变化仍拒绝。实窗发现的 `draftId`／`opinionDraftId` 入口不一致及重定位多发 `status` 已修复并有回归，确认状态仍由服务端写入。
- 追加无 DDL 格式43，冻结026–042不改；读取、升级、旧 writer ceiling、恢复与契约同步。见 [SCHEMA-043-OPINION-REVISION-REPLIES](../migrations/SCHEMA-043-OPINION-REVISION-REPLIES.md)。意见快照沿用既有受管候选与事务，普通 JSON 导入不能伪造意见服务快照，不建立第二套研究真相。

## 有效定向验证

- 新关键行为先失败再修复：格式门、精确表达保护、局部版本影响、候选恢复及旧 draft 幂等、应用入口字段、重定位请求形状和合成 read_result 状态判断均有定向回归。意见核心、版本影响、Research parser、UI DTO／请求、ports 只读合同、保留命名空间、结果读取组合、工作流范围，以及直接受影响的既有论断修订／文献／Results 流程通过；没有运行全仓测试或历史公共门。
- 格式43与相关格式升级／备份恢复3项通过，保持旧账本并拒绝旧 ceiling writer。日志 `.tmp/opinions-format-complete.log`。共享精确修订、Research／UI／ports 组见 `.tmp/opinions-delivery-contracts.log`，相关旧修订见 `.tmp/opinions-delivery-shared-revision.log`。新增回复恢复核心3项、入口1项、合成结果状态2项及最终 UI9项通过，原有效结果复用。
- 受影响 Core、Application、Research、Storage／research-store、Research Room 服务端／客户端和 Agent 测试类型检查通过，最后的测试类型结果为 `.tmp/opinions-delivery-types-cycle-final.log`。全部本轮 TS／TSX 定向 strict lint 通过；窗口脚本使用标准 JS 规则零警告并通过语法检查，`.tmp/opinions-delivery-js-lint-final.log`。未修无关历史 lint。
- **同一真实 built Research Room 项目贯穿通过：** `.tmp/agent-cycle/windows-pi-opinions-6lCxrc/合成意见修订与回复`。五条原意见拆成六项，包含表达与分析说明的复合要求、两条冲突意见、缺第二年数据的再分析及重复文字导致的不唯一定位。窗口实际完成作者处置、完整差异、可信修订采纳和 receipt 关联；关联既有真实成功分析，拒绝伪造作业与未采纳候选充当完成；编辑回复、正式采纳和全部本地导出。
- 修改稿件一处后仅相关回复待复核，真实重定位并正式采纳更新矩阵；新的独立 Pi Run 仅处理作者选择的一项、实际读取三段所需材料并保存新回复，所有旧回复与作者文字保留。意见来源再追加一版：四条精确对应经作者确认保留处置，改写和新增单独待确认；11条新旧原文及历史关系保留，未把未映射范围标成完成。
- 使用真实固定 Windows 独立 Pi0.99.1与本地合成协议服务，响应依据实际工具读回生成，没有向数据库注入模型最终结果。复用此前两次真实成功 Python 作业，本轮新增 Python 执行0、真实外部模型调用0。早期预算中断、驱动时限和 uncertain／awaiting_user 历史原样保留，成功候选从实际记录恢复，没有重放未知请求或重跑成功分析。流程验证不证明科研语义质量。
- 意见编辑、回复编辑、稿件重定位和意见新版入口共四组，各完成中英文×浅／深／高对比，共24组实际窗口状态；1440／1100宽、长内容、键盘焦点和200%文字，无文档横向溢出。代表 capturePage 图像已目视检查。最后重复保存及退出重开保持意见、作者输入、实际依据、未解事项、任务和正式 revision；请求、分析执行及正式产物不增加。最终 `report.json` 为 `passed=true, stage=complete`，`reopenAndIdempotencyChecked=true`，renderer errors为空；末段日志 `.tmp/opinions-window-targeted-reply.log`。

## 交付位置与保留边界

- 最终桌面构建退出0，`.tmp/opinions-desktop-delivery-build.log`；产物 `apps/desktop/dist`，在仓库执行 `pnpm --filter @sestina/desktop start` 启动。构建复用固定 Pi／Node 和 `.tmp/windows-execution/python`，未制作安装器；已有 CJS import.meta 与前端 chunk 体积警告保留。贯穿窗口及重开使用该构建。
- 合成项目目录上一级含实际导出：`逐条回复.md`、`逐条回复_定向复核.md`、`意见处置矩阵_复核后.md`／`.json`、`实际修改索引_复核后.md` 和 `意见定点修订稿.md`，初次导出与最终状态并存。合成库、日志、截图及构建不进入源码提交。
- 本轮闭环没有已知阻断项。仅支持此轮本地单人、TXT／Markdown 与既有受管能力；Office批注／OCR／邮件、外发发送、协作服务器、Team同步、新统计方法、Host／隔离后端及真实模型语义质量均不在范围内。未运行 `pnpm verify`、`verify:public`、`verify:platform`，不宣称历史安装、多平台或发布验收通过；未推送或发布。
- 受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA256仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，不修改、不暂存。全部用户已有资料、参考源码及无关修改保留；只更新本状态及确有变化的格式契约。

---

# 2026-10-17 分析结果到 Results 稿件及选择更新：历史记录

**W03→W05 的两个局部产品增量已连续完成，真实 built Research Room 闭环验收通过；交付源码、可运行桌面构建与本地提交。** 起点为实际 HEAD `0fea5e8`、最高格式41；承接已有改动，定向读取执行包 W03、W05、P01 及直接依赖。本次用户明确授权这两个连续增量、必要格式演进、局部验证、桌面构建和本地提交；最高格式现为42。不恢复历史停止的公共门、安装或多平台验收，不标记 ST-028、ST-030、ST-031、ST-032 或规划包整项关闭。

## 已实现的实际入口

- **A：研究任务 →「分析结果 → 结果表与 Results 稿件」；任务内分析结果也可点「为此分析选择 Results 输出」。** Kernel 从真实已结算作业、输入/方法、执行清单、批准、产物字节及摘要重建来源，固定描述统计与 Pi 分析保留不同身份，不伪造 planId。已暂停/待用户的父任务中，真实成功的独立作业可以使用，同时说明该输出覆盖与父任务其余未完成/未知范围；没有真实作业、unknown 或仅导出计划不能成为结果。
- 用户明确选择一份实际产物、指标/分组和写作目标，核对外发后创建独立 `results_draft`。指定历史结果及用途进入新 Run/Grant；专用只读 `read_result` 重新核验来源并记录完整分页读取，原有 `read_analysis` 同 Run/fence 限制不变。外发为获批统计投影、方法与字典，不自动发送原始数据、全部代码或 reproduction 包。
- 结果表及正文占位符由应用确定性填值，保存原始精度、显示规则、字段/分组、分母、样本口径、变量含义和方法条件；未提供单位保持未知，null 不转0。观察、解释候选与局限分别编辑。手改数字或绑定语境后，文字保留、绑定待校准；额外自由量化主张和科研解释不因数值一致而被核验。
- 保存完整 Markdown 和差异，经既有 Review、可信确认、`register_material` 或 `append_revision`/`expectedCurrentRevision` 与 receipt 采纳；机器可读绑定保存在既有受管候选/材料来源链中。逐项数字可查看原结果、精度及运行依据，Markdown 导出附人可读来源与块状态；重开不重新计算或发送。
- **B：Results 编辑区 →「新分析结果 → 稿件影响与选择更新」。** 明确选择已采纳基线与另一份实际结果，比较输入、方法/代码/执行条件、去重与缺失规则、变量/字典、分组、未知单位及原始数值。没有新执行时只提示需要新分析并接回原分析批准入口；不自动重跑、不自动选择最新 Run。只映射能证明对应的字段和分组。完整结果表是口径一致的更新块；未选择的观察、作者解释和局限保留原文及待复核状态，各块明确标出旧/新来源。冻结基线、来源和选择后预览与采纳，过期准备、变更后的草稿或不一致指标级选择拒绝套用。
- 追加无 DDL 格式42，026–041冻结不改；读取、升级、旧 writer ceiling 与恢复同步接线。契约见 [SCHEMA-042-RESULTS-MANUSCRIPT-BINDINGS](../migrations/SCHEMA-042-RESULTS-MANUSCRIPT-BINDINGS.md)。不新增执行器、旁路数据库、通用统计解析器或科研决定权限。

## 有效定向验证与桌面闭环

- 已有关键失败→通过证据：格式42、无来源绑定 DTO、只读比较门、父任务后续失败但真实独立作业成功。Results 域/数值/DTO、实际工具读取与权限、采纳/幂等/修订/过期拒绝、输入变更后的待分析/新结果可用、手改99保留待校准、指标级伪更新块拒绝，以及相关工作流/上下文隐私定向测试通过。结果来自实际小型统计执行，未注入最终结果。
- 实窗发现并修复共享读取入口将 Results 文档 `blocks` 当作旧式 `rows` 的问题；新增失败→通过回归覆盖真实工具保存后的 `workflowRead`、Renderer DTO 解码、文档计数及 `finish=completed`。单 Agent schema1 根作业不带团队成员字段，来源校验按其实际清单绑定根身份；schema2 和团队身份继续精确匹配，包内 owner 回归通过。尚未保存的比较依赖也接入既有遗忘扫描；遗忘比较输入及随后再次遗忘另一输入的红→绿回归通过，不留下比较正文或阻断后续遗忘。
- 40/41→42副本升级、旧账本精确保持、备份恢复、旧41 writer 预检拒写均通过，日志 `.tmp/results-format-complete.log`。Core、Application、Research Room服务端/客户端及 Agent-cycle 类型检查通过；本轮修改/新增 TS/TSX 定向 lint 零错误零警告。有效记录包括 `.tmp/results-cycle-final.log`、`.tmp/results-delivery-*-types.log`、`.tmp/results-delivery-lint.log` 与后续局部修正的工具输出/日志；未变化的检查复用，不扩大到历史全仓 lint。
- 最终桌面构建退出0，`.tmp/results-desktop-delivery-build.log`；产物 `apps/desktop/dist`，启动 `pnpm --filter @sestina/desktop start`。复用固定 Pi0.99.1/Node 与既有 `.tmp/windows-execution/python`，不制作安装器。既有 CJS import.meta 和前端 chunk 体积警告保留。
- 实窗执行前发现最终 Python 运行时与旧 appearance-probe 目录共享硬链接，Windows 执行器按 `nlink===1` 拒绝，保存为 `not_executed/windows_runtime_identity_rejected`，实际计算未启动。修复构建 snapshot 的复制行为：只解除当前生成路径的链接并写独立文件，不改旧对端、不放宽执行器；同时拒绝源/目的目录重叠。新增红→绿测试证明独立副本及旧对端内容保护，`.tmp/results-python-snapshot-red.log`、`-green.log`；标准 JS lint 通过。最终实际666个文件均独立且摘要符合清单，`.tmp/results-python-delivery-identity.log`。该未执行作业及后续不确定请求继续保留，不重放。
- **同一合成项目完整闭环通过：** `.tmp/agent-cycle/windows-pi-results-SDso7q/合成分析与Results`。真实固定 Windows Pi＋本地合成协议服务累计20个协议请求，写作实际完整读取5页获批 `read_result`；真实外部模型调用0，真实 Python 成功计算恰好2次，每个成功计划仅执行一次。输入6条，包含重复、缺失和A/B两组：首次 keep-first 为保留5条、有效4、总和36、均值9，A/B均值3/15；经原分析批准入口改为 keep-all 后为保留6条、有效5、总和46、均值9.2，B均值原始精度13.333333333333334，显示13.33。
- A 完成实际结果选择、指标/分组/外发范围确认、Pi写作、数字回溯、手改数字立即待校准、作者改写与原生 Review 采纳。B 明确选择另一份结果，展示同输入摘要、不同方法/代码/去重规则和未知单位，只选完整表格块；观察、长作者解释及局限保持原文，继续显示待作者复核。两次 Review 分别注册与追加同一 artifact `rart_6WJV0XXG7CVQM2HZWGP53WPHC9`；修订为 `rrev_7DVF86HKS8N6NH3Q8TWM61884W` → `rrev_586VKQ3240DBJNGRYTTV34RGS5`。导出 `Results-v1.md`、`Results-v2.md` 含实际表、正文、逐块旧/新来源与状态；最终重开请求、结果读取和计算均无增加。
- 同一项目 A/B 分别完成中英文×浅/深/高对比，共12组实窗状态；1440/1100宽、200%文字、长内容、键盘焦点和无文档横向溢出通过。`results-a-table-visible.png`、`results-b-updated-table-visible.png`、`results-b-condition-comparison-and-selection.png` 及代表外观 capturePage 已目视复核。最终 `report.json` 为 `passed=true, stage=complete`，完整路径在上述目录。
- 早期未执行方案、隔离身份拒绝和 provider 不确定记录原样保留且不可选择，没有为恢复而重放。共享读取缺陷发生时，writer 已完成5页读取及候选保存，父 Run 随窗口退出暂停；修复后从该确切规范化候选直接恢复编辑与采纳，未重读、重发或重跑写作。窗口驱动的旧 DTO、定位、Review状态与恢复断言失配已修正，不把未执行 attempt 误计为 Python 成功。退出清除会话凭证后仍不借用旧 Grant。
- 本轮没有已知阻断 A/B 交付的未完成项。支持范围限于现有描述统计合同，未知单位和科研解释继续待作者判断；未验证真实模型或科学语义质量。历史公共门、安装态与多平台状态保持，不以本轮局部通过宣称这些历史验收通过。
- 受保护 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA256 仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，不修改、不暂存。用户已有参考源码、资料、临时合成项目、日志及构建产物不进入提交。未运行 `pnpm verify`、`verify:public`、`verify:platform`，未推送或发布。

---

# 2026-10-16 文献证据矩阵与可编辑综述：历史记录

**本轮 W02/W05 局部产品增量已连续完成；源码、可运行桌面构建及本地提交交付，局部验收通过。** 起点为实际 HEAD `60611a0`、格式40，保留全部用户已有改动。本轮授权覆盖材料→证据矩阵→选定条目综述→既有论断核查，不恢复旧公共门、全仓验证、安装或多平台验收；不把 ST-022、ST-024、ST-028、ST-030、ST-063 整项标为完成。

## 实际入口与闭环

- **A：研究任务 →「文献证据矩阵 → 可编辑综述」→ A 阶段。** 使用已有受管材料，可读取筛选任务的实际用户纳入/排除决定；模型 include_candidate 不代替用户纳入。沿用当前研究问题，选择本次材料、明确摘要/节选/全文/范围未知、填写提取目标、确认集合及外发范围。选择固定 Windows 独立 Pi 的受管多步单 Agent，保存任务并经原生确认运行。
- 结果中的「打开证据矩阵／综述编辑」支持一份材料多条证据，问题/概念、对象与语境、方法/论证、发现/论点、限制/反例、原文/定位及用户笔记分开保存。原始模型归纳保留；用户可编辑归纳和笔记、选择条目并保存不可变新版本。准确摘录由真实 read_source 记录、原修订/片段/UTF-16位置核验，普通编辑不能改写引用绑定。材料数量、证据数量、提供范围及实际读取范围分开；仅摘要、部分读取和未读不显示为全文完整提取。
- 完整预览、理由、既有 Review 与可信确认后采纳矩阵；首次新建受管 JSON 材料，也可明确选择已有同类产物追加修订。已有原件导出支持 JSON，扩展同一导出路径提供 Markdown 表格。旧版本、来源链、备份恢复及遗忘语义保留。采纳矩阵不证明科学结论。
- **B：已采纳矩阵的结果编辑区 →「用此矩阵写综述」，或同一文献入口选 B 阶段。** 打开确切矩阵版本，选择部分条目、写作问题和小节目标，核对将发送的矩阵字段、用户笔记与原始来源片段。请求绑定不可变矩阵摘要、选中条目和原始材料修订；不让矩阵替代原证据，也不外发未选条目的矩阵正文。模型须再次实际读取原来源，输出结构化文本块、证据/综合解释/假设/缺口及逐处引用，由应用生成 Markdown。
- 用户编辑文本块后，引用对应关系显式标为待校准；跨段文字按真实解析片段生成准确范围并保留不确定状态。完整预览经 Review 采纳为 Markdown 材料后，「进入已有论断核查」直接预填正文、原始来源与 mappings，继续原核查、精确修订与影响复核流程。重复相同提交恢复原 Review/receipt；重开不启动请求。来源或矩阵更新时保留历史并显示依赖状态；创建、派发与采纳均阻止失效依赖被当作当前证据使用。
- 追加无 DDL 格式41，026–040冻结不改。新工作流、材料 provenance、读取、升级与恢复按同一格式门接线；契约见 [SCHEMA-041-LITERATURE-PRODUCTS](../migrations/SCHEMA-041-LITERATURE-PRODUCTS.md)。没有新权限系统、调度器、存储底座或论断核查引擎。为保证衍生产物链路可运行，材料读取直接解析请求的注册 artifact 并核验完整祖先链，避免每次 read_source 扫描全部无关待采纳稿件。

## 有效定向验证

- 新关键行为先有失败测试：`.tmp/literature-red.log`；多段编辑映射、派发前依赖变化、禁止内嵌回退分别有 `.tmp/literature-multiline-red.log`、`.tmp/literature-dispatch-stale-red.log`、`.tmp/literature-executor-red.log`。最终文献核心测试覆盖实际工具读取、多证据、未知/部分读取、伪造摘录与未读拒绝、编辑、Review幂等、双格式导出、真实备份恢复、矩阵版本变化、派发前失效拦截、遗忘及重开；`.tmp/literature-final-boundaries.log` 两项通过。
- 相关定向组6文件20项通过（`.tmp/literature-targeted.log`）：文献链路、40→41副本升级/旧账本保持/备份恢复/旧writer ceiling拒写，以及工作流范围、隐私、UI投影、Review身份。材料读取路径和最终失效检查修改后，受影响的文献链路、材料修订、隐私3项重新通过（`.tmp/literature-final-core.log`）；未变化的有效结果复用。
- 真实固定 Windows Pi0.99.1 + 本机合成协议服务通过矩阵→部分条目综述→原有 claim_check；服务只依据实际工具读回构造引用，没有数据库结果注入。`.tmp/literature-pi-native3.log` 为完整通过记录，最终派发边界复核见 `.tmp/literature-pi-final.log`。原始沙箱探测失败、早期串联超时/unknown及窗口驱动失败保留；未放宽 LPAC、预算或权限来通过。
- 最终 built Research Room 共用 `.tmp/agent-cycle/literature-P5lth2/合成文献矩阵综述`：正文、仅摘要且方法缺失、分歧材料和未读材料四份；A 实际4份材料/4条证据/1份部分读取/1份未读；B 仅选择3/4条目。真实窗口完成编辑、准确来源上下文、原生 Review 采纳、JSON与Markdown导出、正确预填与既有核查、重开及来源更新后的失效提示。共17次本机合成协议请求，**真实外部模型0**。
- 同一项目的矩阵与综述分别完成中英文×浅/深/高对比，共12组真实窗口状态，宽1440/1100、200%根文字32px、长内容与键盘焦点、无文档横向溢出；capturePage代表图已目视检查。最终 `report.json` passed=true，最终构建重开 `.tmp/literature-ui-delivery-reopen.log` 本段新增请求0，保留此前验证记录。没有为每个外观状态重跑任务。
- Core、Application、Research Room服务端/客户端与Agent测试类型检查通过；全部修改/新增的TS/TSX文件定向lint零错误零警告，窗口驱动通过语法检查。日志为 `.tmp/literature-types-*.log`、`.tmp/literature-all-changed-lint-final.log`。未清理无关历史lint。

## 交付与保留边界

- 最终桌面构建退出0，日志 `.tmp/literature-desktop-delivery.log`，产物 `apps/desktop/dist`；从仓库执行 `pnpm --filter @sestina/desktop start` 可启动。构建复用已有固定Pi/Node与 `.tmp/windows-execution/python`，未制作安装器。既有CJS import.meta和前端chunk体积警告保留，真实构建运行已核验。
- 引用位置和状态机验证不是科研语义质量验证，未做真实模型质量评价、联网检索、全文下载或系统综述检索。仅支持本轮既定 Windows 单Agent受管入口；跨段或用户编辑后的映射须在既有核查界面校准。历史公共门、安装态与多平台未通过/未验证状态保持；未运行 `pnpm verify`、`verify:public`、`verify:platform`，未推送或发布。
- 受保护的 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA256仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，不修改、不暂存。参考源码、真实资料、合成数据库、日志与构建目录不进入本次提交。仅更新本状态与确有变化的格式契约。

---

# 2026-10-16 精确稿件修订与逐论断增量复核：历史记录

**本轮 A、B 两个增量连续完成，源码、桌面构建及本地提交交付。本轮局部验收通过；历史公共门和安装态未通过状态保持，不代表正式发布验收通过。** 起点为实际 HEAD `1dcbf33`、最高格式39；按本次用户授权实施，不恢复旧公共门、安装验收或真实外部模型。最高项目格式现为40，既有固定 Windows Pi0.99.1、受管多步、Grant、RequestBroker、工具与分析能力直接复用。

## 实际入口与新增行为

- **A：研究任务 → 论断核查结果 →「选择并编辑稿件局部修订」。** 查看各项原文、模型建议、理由与原引用，勾选部分修改并编辑用户替换文字，保存草稿后查看完整差异和完整采纳文本；填写理由后送入既有 Review，经原生可信确认，沿用 `append_revision`、`expectedCurrentRevision`、事务与 receipt 保存同一 artifact 的新 revision。材料与来源中的旧、新版本及导出入口继续有效。
- 修订绑定项目、原 run/candidate/row、artifact/revision、原件及解析摘要、片段位置、UTF-16 范围、准确 UTF-8 字节范围、原文/模型建议/用户替换和引用。仅允许能无损处理的 UTF-8 TXT/Markdown；BOM、CRLF、中文和代理对按真实字节核验。选中项基于同一不可变原稿计算；重叠、越界、原文不匹配、歧义/不确定位置、非法 Unicode、预览不一致及过期基线拒绝套用。过期后保留草稿和输入。PDF/DOCX继续只读，不产生伪称保留版式的文档。
- 草稿及最终材料均为不可变受管候选，复用原来源追踪、备份恢复、遗忘与受管副本处理。模型建议、用户草稿和正式采纳分别留痕；采纳文字不会把论断自动升为 supported。重复准备或提交恢复原 Review/receipt，不追加重复 revision；用户修改选择或文字后必须重建最终预览。
- **B：研究任务 →「变更影响与增量复核」。** 在稿件或来源更新后，逐论断显示需复核、适用性待核、有依据可复用、禁止复用、依赖未知及具体原因、原 run/candidate/row 和当前位置。采用实际修订链转换位置；外部新稿只接受可验证的唯一精确上下文，删除、歧义和上下文变化保留不确定状态。
- 新结果的依赖证明由服务端依据真实请求和工具读取形成，包含完整共享上下文、实际材料/片段、全部共享映射、来源版本、方法、研究目标、执行及权限身份。只有完整读取与依赖绑定可证明的历史项才复用；旧记录或读取不完整不回填证明。“句子未变”不单独构成复用依据，来源更新也不自动反转原科学判断。
- 现有影响准备路径只把用户选中的待重核 mappings 放入新 Run 和实际外发工作流投影，保留实际观察过的共享材料依赖范围，重新批准后才执行。历史复用由服务端重核原 row 摘要及完整绑定，不接受模型 `reusedFrom`，不借用 screeningReuse。结果区区分本轮新检查、历史复用、待复核和未处理，分母以本轮选择集合计；继续从增量 Run 查看影响仍保留完整原始覆盖范围，并可引用上轮真正执行过的新结果。
- 追加无 DDL 格式40，冻结026–039不改；升级、读取、恢复及旧 writer ceiling 接线同步。契约见 [SCHEMA-040-CLAIM-REVISION-IMPACT](../migrations/SCHEMA-040-CLAIM-REVISION-IMPACT.md)。

## 本轮有效验证

- 先有缺口失败测试：`.tmp/claim-revision-red.log`、`.tmp/claim-impact-red.log`；增量 Run 继续查看完整覆盖另有 `.tmp/claim-followup-red.log`。最终新增局部测试通过：精确局部修改/幂等/重开/导出/实际备份恢复与遗忘、过期和重叠拒绝、选中映射/拒绝模型伪复用/连续覆盖、39→40副本升级/旧账本保持/备份恢复/旧 ceiling 预检拒写。最终受影响的3项见 `.tmp/claim-core-final.log`；格式测试见 `.tmp/claim-final-local.log`。未变化的 Review 身份5项和工作流 UI8项通过结果复用自 `.tmp/claim-local-tests.log`，合计17个不同局部测试。
- 真实独立 Pi 新增集成用例通过：`.tmp/claim-pi-final.log`，1项执行通过，其余4项明确因定向筛选未执行。三条建议中只采纳一条用户编辑文字，再更新来源甲；增量仅检查甲，丙引用在完整新稿及独立来源乙上实际执行的独立结果，乙因旧请求未读完整声明上下文仍未知。核对实际请求和真实 `read_source` 工具读回，未注入最终结果。初次原生测试所有行为完成后因夹具重开连接未释放而清理失败，失败日志 `.tmp/claim-pi-cycle-native.log` 保留；修正连接释放后的定向复测通过。
- **真实桌面同一项目连续闭环通过**：`.tmp/agent-cycle/claim-revisions-SbG3Fs`。初始核查7次、独立依赖核查7次、增量核查9次，共23次本地合成协议请求；外部真实模型0。最终 `reopen-final-build.json` 为 passed=true，继承先前实际记录并明确本段新增请求0。真实窗口完成选择一项/编辑/完整差异/原生确认采纳/精确导出、来源新版本采纳、影响预览及部分选择、真实独立 Pi 增量执行、合并视图、冲突输入保留和完整重开。
- 最终构建原生窗口实际测得中英文×浅/深/高对比六组视口，1440×950与1100×950、根文字32px（200%）、长未选中替换文字、键盘焦点和无文档横向溢出通过；实际 capturePage 代表图已目视复核。未选中长文字保存后，完整预览及已采纳导出仍不改变。最初截图未验证正确主窗口宽度，不充当多宽度证据；最终报告的 viewports 与 `final-*-1440/1100-200.png` 提供实际尺寸证据。
- 窗口驱动的粘贴换行预期、包含 option 文本的标签定位、重开语言和会话就绪等待失败均原样保留。执行阶段已完成后只继续同一项目的重开与显示核验，没有重跑成功的模型任务。最终重开日志 `.tmp/claim-window-viewports-final.log`。
- 相关 Core、Application、Research Room（服务端与客户端）和 Agent 测试类型检查通过；生产改动及新增行为测试的定向 lint 零错误零警告。最后受影响文件结果见 `.tmp/claim-changed-lint-final.log`；此前未变化文件有效结果复用。未清理历史 lint，未运行全仓或全平台矩阵。

## 交付位置与保留边界

- 最终桌面构建 `pnpm desktop:build` 退出0，`.tmp/claim-desktop-delivery-build.log`；构建目录 `apps/desktop/dist`，直接启动已构建桌面使用 `pnpm --filter @sestina/desktop start`。重建时使用已有 `.tmp/windows-execution/python` 作为 `SESTINA_PYTHON_BUILD_SOURCE`。复用固定 Pi/Node及已有受限 Python 资源；既有 CJS import.meta 和前端 chunk 大小构建警告保留，不影响本轮实际运行。
- 本轮没有已知阻断这两个闭环的未完成项。未新增安装器、发布或远端推送；真实模型及科研语义质量仍未验证。**公共门、全仓 verify 和安装态历史未通过记录保持，不以本轮局部通过宣称正式验收通过。** 未启动 `pnpm verify`、`verify:public` 或 `verify:platform`。
- 用户已有改动、参考源码、真实研究资料、旧交付与失败记录未改。`tests/post-0.2/foundation/progressive-brief.test.ts` SHA256 仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，不暂存。生成数据库、日志、构建产物及合成项目不纳入源码提交；仅更新本状态与确有变化的格式契约，不新增计划或交接报告。

---

# 2026-10-15 论断核查与资料筛选接入 Windows 独立 Pi：历史记录

**按用户明确要求停止所有测试，本轮到此交付。两个单 Agent 科研工作流、真实 Windows Pi 本地合成闭环与最终桌面构建已完成；公共门已中止，不能记为通过。** 本次从实际 HEAD `a6cbb94c543a2485bc8a812a24b97bebc95a4b9c`、最高格式38增量实施，依据本次用户授权替代相关历史停止限制。主实现提交 `e1b22291149dfcf58b42efefbcafb6e6118dfe7b`，当前格式配套测试提交 `377be48dd67b96d02e71389b657346f0a0f5dcff`，字段兼容修复提交 `3e054aead1165e11d908b36d78092b462aca8f45`。下方安装验收仍为历史记录，本轮没有恢复该流程。

## 已完成的接线与边界

- 研究任务中选择 Windows 独立 Pi、受管多步和任务上限后，科研工作流的 claim_check / screening 创建请求传递同一 hostProduct / managedPi。没有内嵌 Provider 仍可创建，界面显示实际 Pi0.99.1 身份与单 Agent 范围；严格单请求、其他 Host、独立首轮协作等不合法组合明确阻止，不切换执行器。内嵌工作流和离线分析保留。同时配置两种连接时，外发提示指向选定 Pi，不展示内嵌接收方。
- Kernel 与 Application API 只开放固定 Pi0.99.1 / windows_lpac_brokered_v1 受管执行与这两个单 Agent 工作流的组合，沿用 Run、Grant、工具和累计预算。正文、映射及筛选规则首请求均要求非空材料范围且每项显式允许外发；来源引用继续逐项校验，空材料筛选或未授权材料拒发。
- 从原 screening-reuse 提取共享校验构造。内嵌与受管 Pi 的实际请求携带 workflow、schema/revision/rulesRevision、复用项和输出合同；受管恢复消息缺少投影时补入当前校验投影，存在冲突则 request_binding_changed，预留和实际发送前重算完整绑定。原团队消息的纯文本 workflow 指令与科研投影区分；结构化 workflow 或任一绑定伴随字段仍严格校验。结果继续由原工具及 normalizeWorkflowResult 校验后进入原结构化界面。
- 追加无 DDL 格式39：schema38 的封闭 AgentScope parser 拒绝新持久化组合，必须用格式门阻止旧 writer。026–038冻结，沿用校验副本升级、备份和恢复；34–38源格式升级、39备份恢复及旧 ceiling 预检拒写通过。契约说明为 docs/migrations/SCHEMA-039-MANAGED-PI-RESEARCH-WORKFLOWS.md。没有第二套工作流引擎、权限系统或账本。

## 实际完成的两个用户闭环

- **论断核查通过**：无内嵌 Provider，在真实 built Electron 中选择独立 Pi，配置正文、来源及映射，原生批准范围；真实 Pi 读取7个片段后通过工具保存结构化 JSON。可定位项展示真实摘录及 UTF-16 原文位置，证据不足保持 insufficient_evidence；缺原文和映射不确定项保持 source_unavailable / mapping_uncertain。仅选部分元数据结果进入既有 Review，经可信确认保存研究决定与 receipt，没有升级为已支持。
- **资料筛选通过**：同一项目确认规则及4份材料范围，原生批准后真实 Pi 完整读取并保存3项结构化结果，包含正文纳入依据、实际重复文本候选及待人工项。分母保持 total4 / processed3 / unprocessed1 / needsHuman1；刻意未处理项使 Run 正确保留 awaiting_user / output_incomplete。实际完成人工排除、重复提交幂等及撤回，保留理由、历史和全部原件。
- 桌面闭环合计15次本地合成协议请求（论断9、筛选6），真实外部模型0。服务根据实际工具读回构造响应，没有向数据库注入最终结果。分段继续使用同一项目，已完成论断未重跑，筛选保存后只继续人工、显示与重开；尾段 requests0。结果、撤回和已提交 Review receipt 重开后保留，无自动外发。最终报告 `.tmp/agent-cycle/windows-pi-workflows-6dC3gB/report.json` passed=true，明确区分本段0与此前9+6请求。
- 窗口复用 tests/agent-cycle/electron-workflows.mjs 的 SESTINA_WORKFLOW_HOST=managed-pi 模式，默认 Chromium sandbox 保持。中英文×浅/深/高对比、1440/1100、键盘、长内容与200%文字均在实际窗口检查，capturePage 图像及代表状态目视复核保留。最终构建另在同一项目复核双连接接收方提示和既有结果，`.tmp/agent-cycle/windows-pi-workflows-6dC3gB/final-build-window.json` passed=true、requests0。早期 GPU 环境失败、页面重挂载后漏重选 Host、误要求未处理批次 completed 的驱动失败保留；仅局部修驱动并继续已有项目。

## 验证、交付与剩余状态

- **公共门未通过：按用户要求中止，缺少完整公共门收据。** 提交3e054ae，日志 `.tmp/windows-pi-workflows-public-3e054ae.log`，报告目录 `.tmp/windows-pi-workflows-public-3e054ae/`。中止前已通过生产 lint、14项类型、公共单元458/458及冻结契约；已观察到 Pi 分析授权11/11、原有 Windows Pi团队10/10及受管单 Pi多步组通过。其余 Agent、foundation与末段未完成，本轮没有完整正式结论。测试进程已结束，不继续补跑。
- 首次公共门e1b2229 exit1，公共单元457/458，唯一失败是当前项目仍期待格式38；连同同类 foundation 创建断言修正为39，定向1/1及2/2通过。377be48公共门在中断前暴露6项团队分析失败，未生成完整exit收据，记录 interrupted；已确认本次 workflow 同名字符串误绑定回归，修复后13/13边界与真实 parallel/correct 场景通过（1执行、5筛选未执行），不将其记为全组通过。失败与中断证据均保留，不改标。
- 本次最小行为测试包含真实 RED/GREEN：无 Provider 创建、授权组合、实际请求投影缺口、冲突恢复、空材料外发和旧团队指令兼容。真实 Pi 工作流集成4/4、受管边界13/13、工作流 UI8/8、同规则复用/改规则重读、错误来源/引用、暂停重开明确继续与重复候选保存通过。目标 lint零错误零警告、Agent测试类型及相关包类型通过；最终正式分组结论以完整公共门收据为准。
- 最终 `pnpm desktop:build` exit0，日志 `.tmp/windows-pi-workflows-build-final.log`；构建位于 apps/desktop/dist，包含 main.cjs、client、固定 Pi/Node 与受限 Python。运行 `pnpm --filter @sestina/desktop start`。重建时将 SESTINA_PYTHON_BUILD_SOURCE 指向本项目既有 .tmp/windows-execution/python，再执行 pnpm desktop:build。未制作安装器或改动旧交付。
- **完整 pnpm verify 不能记为通过**：前轮已确认全仓历史 lint 阻断，依本次“不运行已知失败命令”的要求没有重复执行或清理历史 lint；定向检查与公共门不能替代它。真实模型与科研语义质量未验，不声明安装或多平台验收通过。
- 用户原有 tests/post-0.2/foundation/progressive-brief.test.ts SHA256仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，未改未暂存；参考源码、真实资料、历史交付与失败记录保留，生成项目/日志/构建不提交。已停止所有测试，仅收口本记录和本地提交，不追加验收、审计、安装或优化；本次固定合成路径夹具及证据留在 .tmp，未再执行清理脚本。

---

# 2026-10-14 团队分析复核与 Windows 本地交付：历史记录

**按用户明确要求结束本轮，不再追加检查。产品代码、正式公共门、新安装包及独立安装已完成；最终完整 Windows 分析协作安装态验收未通过，不能宣布本阶段全部验收完成。** 最终产品提交为 `362778c89e24f295a538fdc394633ed9ae6faa06`，tree `199719faddafaa02c27ccff90085522df4b1957f`。本次收口提交仅更新本记录和安装验收驱动的滚动等待，不改变安装包产品。真实外部模型请求为0，继续按用户决定跳过；没有修改真实研究数据、公开发布、启用生产更新或扩展其他Host/后端/依赖。

## 已实施的能力

- 在现有Pi团队任务接入第一阶段受控分析，复用TeamExecution、AnalysisJob、父fence、调度及预算。计划明确owner/task/agent/方向版本/批准身份，批准后仅一个owner执行一次；检查者、协调者通过只读入口读取同一真实代码、方法、输入版本、manifest和结果，验证权限、任务与摘要，完整读取后才允许引用。独立首轮披露屏障保持，宿主路径/凭证/执行器内部信息不进入Pi。
- 汇总候选区分实际数值、检查问题、解释及未解决分歧，保留输入、代码、清单和结果链接，复用已有脚本/Notebook/复现与导出入口。正式采纳只通过用户Review和Kernel。新方法/代码形成新计划及差异，继续讨论不授予执行权。
- 工作台显示待确认、执行中、检查者等待、已完成待复核、失败/未知与复核交付。重复计划不重复执行，越权/跨任务/旧方向拒读，unknown不重发，发布中断仅补发布，成员失败保留完成产物。父任务300秒、8个作业/64个产物/40000毫秒累计分析预算不增加；沿用256MiB、4秒CPU、5秒执行、单进程、固定输出槽及标准库。
- 无DDL格式38，026–037冻结。跨父任务同候选ID的Review接入绑定run+candidate，旧未linked草稿只按相同run/connection/envelope恢复；真实RED及相关回归通过。362778c修复活动投影：精确内存绑定KernelRuns/run/plan/attempt/owner，实际execute_analysis期间显示running，finally清除；持久dispatch仍unknown，fresh KernelRuns重开未知作业不重发。普通Windows定向team-analysis/pi-analysis20/20、相关生产lint/类型通过。200%产物列表长摘要仅窄加换行；实际built renderer和最终安装版六外观验证通过。

## 公共门与分析协作工程：通过

- 正式`pnpm verify:public`在产品362778c实际exit0、有效收据：`.tmp/windows-pi-team-analysis-20261014/public-full-362778c8/`；unit458/458、Agent533/533、foundation396/396，共1387、零失败零跳过，三份报告SHA256与shared-public.json逐一相符。生产lint、14项类型、冻结契约、脚本/文档/shape/架构/公开历史尾段执行通过；沿用第一阶段报告误判修复。
- 正式Agent组中parallel/independent/open×correct/method_error六项全部通过：真实独立Pi、本地工具结果驱动合成服务、真实Windows受限Python，各批准作业执行一次。正确6行去重5、重复1、缺失1、非缺失4、sum36/mean9，A均值3/B均值15。明确错误代码绕过去重且正常退出，sum46/mean9.2，检查者读取真实代码及结果形成问题和分歧，协调者引用实际产物，不自动修改方法或正式结果。实际生成statistics.json，不将支持的CSV/TXT写成已实际生成读取。
- 重复作业、跨任务/越权、旧方向、检查者失败保留产物、unknown恢复、发布中断及原单Pi/团队恢复由正式相关组覆盖；不重复未变化历史隔离矩阵。08:10中断公共门没有exit、保留为中断，随后正式全跑通过。授权的固定符号链接夹具UAC创建、普通用户核验，公共门后restore-target及cleanup均exit0，记录`public-full-362778c8/symlink-cleanup.json`，不改系统设置。
- **完整pnpm verify未通过**：最后实际执行为ed70e79f，`.tmp/windows-pi-team-analysis-20261014/verify-final-ed70e79f/exit.json`记录exit1，停既有全仓lint（12621 errors、552 warnings），后续串联未执行。依用户收口要求不在362778c重复同一已知失败或处理历史lint；定向lint和公共门通过不能替代全仓verify。

## Windows 最终安装态：部分完成，完整验收未通过

- 最终新包真实NSIS独立安装exit0：`.tmp/windows-pi-team-analysis-20261014/install-362778c8/installed`。旧安装5个文件/2个HKCU键前后相同且完整恢复，新版本注册另行保留并核验。安装版packaged=true、默认Chromium配置，随包Pi/Node140个文件、CPython3.12.10标准库666个文件及身份验证；测试profile只用System32工具路径，不依赖开发目录或全局Pi/Python。原240字符保护保持，短目录233通过，旧长目录243被拒、0请求。
- 最终实际原生报告`.tmp/agent-cycle/windows-pi-team-analysis-CYCHW4/report.json`：77次本地合成协议请求，真实外部模型0。正确流程一次执行，检查者完整读取analysis.py/input.json/execution-manifest.json/statistics.json，协调者三项实际引用；来源与代码/结果往返链接通过，用户实际Review采纳，reviewId `rrvw_58K83S8T7SV8H9SR9J6Z43WNA2`。独立错误情景一次执行，实际46/9.2、问题/分歧及draft Review保留，正确正式结果不变。关闭重开后批准/attempt/引用/产物/Review保留，无新增请求或重算。
- 中英文×浅/深/高对比六组安装版真实原生截图及断言通过，1440/1100宽度、键盘、长代码、200%文字、实际视口和无文档横向溢出；六张已目视复核。早期来源跳转滚动失败3Ro799在同安装版已有合成项目窄验证后仅修有限5秒稳定等待，保留真实视口断言；语法和安装契约12/12通过。mcwdxV、0cZnP1及3Ro799旧失败不冒充最终通过。
- **最终平台入口实际exit1**：`.tmp/windows-pi-team-analysis-20261014/installation-run-final-362778c8/20261014T113631415Z-ea29466735a44268895fa0a59a3579b8.json`；阶段`cancel-active-analysis`，waitForOwnedPiProcess等待45秒未捕获符合入口/归属条件的Pi。该合成父任务记录为paused、lastError=source_changed；不能仅凭此认定进程定位问题或产品无问题，原因未完成核对。窗口cleanup.childExited=true且无cleanupError，有限防休眠请求已释放。用户随后明确要求不再补检查，本轮结束。
- **未通过完整验收：缺少最终安装版活跃取消/关闭收敛、schema36副本升级38/备份恢复及真实旧writer拒写的本次验证。** 这些阶段没有完成，不使用旧聊天/单请求或旧包证据替代。schema36合成原件`.tmp/agent-cycle/windows-pi-team-ui-dnpnae/合成多步研究`及旧安装保留，未修改真实项目。后续如明确恢复，先核对上述失败与作业事实，只补必要剩余路径，不重算正确/错误已完成分析。

## 已生成的本地交付物

- 安装包仓库相对路径：`release\windows-local-preview-20261014-362778c8\Sestina-0.3.0-g10.362778c8-win32-x64.exe`，180389001 bytes，SHA256 `f8fa839e8987d1e62498903c4ef0f6a0cf3130426d65034b7566efd82d54a1f3`，对应产品commit362778c/tree199719fa。只在产品稳定、正式公共门exit0后打包。
- 同目录candidate-manifest.json SHA256 `0656cd8ab68fefef1541b5ea3d20906ab461abcf6c7f2de916d6df77948cc1a7`；unsigned-core.tar.gz为101532220 bytes、SHA256 `30fea6387139dfc5a9dfd104b8922d240370a5be5d9f106b698509eb73e43940`。SHA256SUMS四项一致，core881原项/881重压缩项逐项核验，使用既有确定性tar/gzip重压缩逐字节相同，展开277227406字节；不声称外层NSIS跨机器可重现。
- 安装包及安装主程序Authenticode均NotSigned，未签名本地预览，生产更新根为空，未公开发布。完整平台验收缺项、全仓lint未通过、真实模型与研究语义质量未验均保留。旧安装、旧包、失败记录、用户改动与本文件历史正文保留；用户progressive-brief.test.ts原SHA256 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`未改、未暂存。不提交生成数据库/日志/缓存/安装包，不新增重复交接文档。

---

# 2026-10-10 Pi 任务内分析执行闭环：历史记录

**Windows 单任务合成产品闭环与完整 pnpm verify:public 通过；完整 pnpm verify 因既有全目录 lint 债务未通过。本阶段实施已完成，真实外部模型请求为0。** 本阶段从实际 HEAD `6e7cfbeca92eb5a52153b941d013aa96b38ab93b`、最高格式36增量实施，依据本次用户明确授权替代旧停止限制。直接复用固定独立 Pi 0.99.1、多步工具桥、Windows 受限 Python 和既有 AnalysisJob 后端；没有重新接入源码包、第二个调度器、安装器或公开发布。主实现提交为 `b52649f4cf9669cf1631b27ae795e28157432471`，最终产品收口提交为 `96fd5ae66760d1dc216b4ac2a50079df4f6f6176`、tree `09224eac275241f171323fdc1d82614b1604372a`；包含既有合成夹具兼容修正和本作业产物引用的严格绑定。

## 实际能力与持久契约

- 现有单任务选择 Windows Pi 的“受管多步 · 任务范围授权”，勾选“允许 Pi 提出任务内分析方案（具体方案另行确认）”。Pi 获得窄的 `propose_analysis`、`execute_analysis`、`read_analysis` 工具。其他 Host、团队任务和手动 AnalysisJob 的运行入口保持原有边界。
- 产品生成不可变 `analysis_plan` 身份，绑定项目、父 Run、当前任务/参与者、方向、授权/撤权代次、输入版本与原件/解析/快照摘要、方法/变量/处理规则、字典、代码或明确选定的 Notebook 可见单元、实际环境、隔离与资源、固定输出槽。现有任务界面展示完整方案和代码；主进程拥有的可信确认生成用户 `analysis_approval`，绑定准确 planId / planDigest。有效且完全相同的计划复用批准；改输入、方法、代码、环境或权限必须新绑定。模型不能用 approved 字段、路径、命令或环境变量启动执行。
- 父 Agent Run 保持唯一执行所有者。分析服务在原账本使用 `analysis:<planId>` Attempt 和父 fence，直接复用原受限执行端口，不调用 `AnalysisJobService.start(parentRunId)` 再次 claim。执行事实先持久化，随后发布脚本、无继承输出的 Notebook、实际 JSON/CSV/TXT、执行清单和复现记录。Interpretation 仍是候选，产品追加来源、代码与执行身份，经原 Review 进入 draft，只有用户能作研究决定。
- 回读重新校验准备/结果清单的完整执行身份、输入和代码、原生运行时/隔离证据、产物字节与摘要及受管候选。退出0、模型数字、Notebook 旧输出不足以成为已验证结果。同一调用或计划不重复执行；发布中断只补发布；可能已执行而结果丢失保留 unknown，禁止自动重跑。暂停、取消、撤权、改向与产品关闭通过父 fence 和所属原生 Job 停止 Python，未按进程名称终止用户进程。
- 任务最多8个分析作业、64个分析产物和40,000毫秒累计分析时间；已知耗时包含原生探测/启动，未知执行保留预留。每次沿用标准库、256MiB、4秒 CPU、5秒代码执行、单进程及四个固定输出槽；任务时间、工具、候选字节、token 和网络预算同属父任务，暂停/恢复不重置。没有新增绘图库、包管理器、通用 shell 或任意文件系统工具。
- 本地执行不授予外发。分析工具在预留前重建完整输入 SourceRef；方案、代码、实际输出和安全错误继承其输入与父任务许可。未覆盖来源阻止下一轮模型请求，内容留在本地。CSV 合成夹具按实际全部解析字段授权；不放宽输入完整性检查。
- 追加无 DDL 的 migration037，最高项目格式37、基础/最低 Kernel 仍25。冻结026–036没有改写。当前迁移/备份/恢复/只读兼容入口识别37；34/35/36迁移保留旧记录与完整备份，旧 writer 写前拒绝新格式，未来38负控拒绝。最小契约见 [SCHEMA-037-PI-TASK-ANALYSIS](../migrations/SCHEMA-037-PI-TASK-ANALYSIS.md)。

## 本轮验证与实际窗口证据

- 行为 RED 先于实现：`.tmp/pi-analysis-red.json`，报告/清单分类 RED `.tmp/pi-analysis-shape-red.json`；缺少原生执行证据的完成负控 RED `.tmp/pi-analysis-native-red.json`。授权、代码变化、越权读取、重复调用、暂停/取消/撤权、结果未知、仅补候选发布和仅本地来源回归由当前正式 Agent 测试入口执行。
- 最终产品提交96fd5ae的桌面构建 `pnpm desktop:build` 退出0，`.tmp/pi-analysis-build-complete.log`；使用已有受限 Python 资源，未新增安装器。`node scripts/verify-desktop-runtime.mjs` 退出0，`.tmp/pi-analysis-runtime-complete.log`。构建路径 `apps/desktop/dist`，本地运行沿用 `pnpm start`。本次精确引用修复不改变既有正常单作业的界面与操作，复用29张实际窗口证据；后续仅测试夹具与验证记录更新，`git diff 96fd5ae HEAD -- apps packages scripts` 为空，构建输入未改变。
- 最终实际窗口报告 `.tmp/agent-cycle/windows-pi-analysis-ui-a6kXWa/report.json` 为 **passed=true**。真实独立 Pi0.99.1 / 真实 Windows 受限 Python / 明确本地合成服务完成6次模型协议请求、1个分析作业、5个复现/执行产物以及解释和核查候选。首轮提出计划后暂停，取消具体方法确认没有执行，批准后才执行；服务核对后续请求携带本次 Python 输出，再由该输出构造解释，不预置最终数字替代运行。解释进入 draft Review，关闭重开后仍同一结果、预算与 Review，未增加请求或作业。
- JSON / CSV 合成输入均预先约定6行、1行重复、1个缺失值；按 subject/group/value 保留首行去重，缺失值不参与数值计算但保留记录。手算：去重5行、非缺失4行、总和36、均值9，A组总和6/均值3，B组总和30/均值15。工程结果只证明本阶段调用与身份闭环，不证明真实模型或科研方法质量。
- 实际窗口有29张截图：中英文×浅/深/高对比、1440/1100桌面宽度、200%文字、完整环境与长代码、键盘、取消/批准、结果候选及待定 Review。目视复核相关新交互；未变化的隔离与原页面证据继续复用。窗口驱动早期失败报告原样留存：60秒范围被视觉检查耗尽时产品按预算停止；随后明确通过现有界面批准300秒范围。候选按钮定位修正为实际 group，未删断言。
- 最终本阶段生产文件/新增测试 lint **零错误零警告**，`.tmp/pi-analysis-lint-final.log`；Agent 测试类型检查退出0，`.tmp/pi-analysis-types-final.log`。仓库 shape 正式命令退出0，`.tmp/pi-analysis-shape-final.log`。历史 release/public-unit.json 原件仍在，生成 Vitest 报告文本与实际发布清单分类检查，发布清单未展开变量仍拒绝；没有排除整个 release。
- **最终完整公共门通过**：`pnpm verify:public` 退出0，日志 `.tmp/pi-analysis-public-closed.log`，收据 `.tmp/pi-analysis-public-closed/shared-public.json` 绑定源码提交 `d4d7ff2ccd8eeb128a60061752aa1b7d9801c94e`。生产 lint、14项类型检查、public-unit **446/446**、Agent **513/513**、foundation **396/396** 全部通过，三组 Vitest 合计 **1,355项、零失败、零跳过**。正式命令的独立 Node/offline 契约、固定来源/配方、结构、脚本语法、仓库、文档、shape、架构及公开历史末段全部执行通过；三份报告的 SHA256 与收据逐项相符。此后的最终记录提交仅修改本文件，产品与已验证测试输入不再改变。
- **完整 pnpm verify 未通过**：最终稳定内容的 `.tmp/pi-analysis-verify-closed.log`，退出1，停在全目录 lint，**13,321 errors +556 warnings =13,877诊断**，后续串联步骤未执行。本轮夹具新增诊断已消除；原有多余断言被显式存在检查收窄，较前轮减少1条警告。未开展历史 lint 全面清理，局部与公共门不能替代这条命令。
- **前轮完整公共门未通过**：`pnpm verify:public`，日志 `.tmp/pi-analysis-public-final.log`，正式报告目录 `.tmp/pi-analysis-public-final/`。生产 lint、14项类型检查、public-unit446/446通过；Agent/恢复513项中503通过、10失败，后续基础与末段没有执行。失败源自本轮 CSV 夹具改变旧 sourceRef 接口，以及直接产物预算遗忘后回退；已修正原接口和累计统计，并复测受影响行为。前次 format36夹具失败及 lint诊断报告均保留，没有重标为通过；最终正式通过结果另见本轮完整收据。
- CSV 实际产物发布中断后，反转已读来源顺序再关闭/重开；回归先得到 idempotency_conflict 的 RED，修正为按持久化作业的来源发布和生成复现记录。`.tmp/pi-analysis-publication-canonical-green.json` 两项通过，Python 均只执行一次；完整行为与隐私回归入口为 `.tmp/pi-analysis-budget-privacy-green.json`。
- 修复后定向行为 **15/15通过**（11项分析 +4项遗忘/隐私预算），`.tmp/pi-analysis-budget-privacy-green.json`；其余四个旧接口回归文件合计10/10通过，`.tmp/pi-analysis-fixture-compatibility.json` 中两项预算遗忘失败原样保留，由随后的15/15回归确认修复。跨任务负控强化为拥有相同分析工具权限的另一个任务仍拒绝读取，`.tmp/pi-analysis-foreign-run-green.json` 1项执行通过、10项因筛选未执行。最终预算/发布 lint退出0，`.tmp/pi-analysis-budget-lint.log`；Agent测试类型退出0，`.tmp/pi-analysis-fixture-final-types-2.log`。
- 结果回读的同名同摘要候选负控先得到 RED（`.tmp/pi-analysis-job-candidate-red.json`）：无关候选的字节完全相同也不能代替本作业的引用。改为按计划身份读取确定候选，额外核对运行方向、来源、摘要和字节；`.tmp/pi-analysis-job-candidate-green.json` 两项执行通过、9项因筛选未执行，兼容发布中断与重开且Python不重跑。相关 lint和类型均退出0，`.tmp/pi-analysis-job-candidate-lint.log` / `.tmp/pi-analysis-job-candidate-types.log`。
- 精确产物绑定修复前的公共门已中断。`.tmp/pi-analysis-public-committed.log` / `.tmp/pi-analysis-public-committed/` 保留了中断前生产 lint、14项类型、public-unit446/446，以及原有 Windows Pi团队10项、多步12项、新分析JSON/CSV2项和后端/迁移等已通过结果，不作为完整通过证据。`.tmp/pi-analysis-public-delivery.log` 同为中断前轮。
- 精确产物绑定后的完整公共门 `.tmp/pi-analysis-public-complete.log` 退出1：生产 lint、14项类型与public-unit446/446通过；Agent513项中512通过，仅既有CPU负控失败，基础与末段未执行。11项新增分析、JSON/CSV真实Pi两项和前轮十项接口/隐私回归均通过。原样独立复测 `.tmp/pi-analysis-cpu-recheck-1.json` 同处失败，未忽略或重标为通过。
- 定点调整既有CPU负控的观察窗口：1秒Job CPU配额与全部原断言保留，CPU测试的墙钟观察从5秒改20秒；单独100毫秒墙钟、输出1024字节和内存64MiB负控保持原参数。依据 [微软Job时间限制说明](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_basic_limit_information) 的周期检查语义区分两种限制。`.tmp/pi-analysis-cpu-observation-{1,2,3}.json` 连续三次资源负控通过（每次执行1项、筛选未执行7项）。未改变Launcher、受限Python后端或产品的5秒代码墙钟/4秒CPU配置；最终正式公共门包含并通过该8项Windows执行边界回归。
- 提交37d4c34的完整公共门 `.tmp/pi-analysis-public-final-accepted.log` 退出1：生产 lint、14项类型、public-unit446/446、Agent513/513（零跳过）均通过，Windows资源8项包含CPU观察修复也通过；基础396项中394通过，只有项目创建/备份的两个当前格式断言仍为36，实际37。其余末段未执行。此为migration037配套测试遗漏，未改写旧迁移或研究行为。
- 定点更新 `foundation/kernel-start.test.ts` 当前创建格式与 `foundation/desktop-recovery.test.ts` 当前备份格式为37，未知项目/历史格式/完整性/网络/恢复保护断言均保持。`.tmp/pi-analysis-foundation-format-green.json` 两文件12/12通过，原有 `progressive-brief.test.ts` 未修改。配套测试修正提交为d4d7ff2，最终完整公共门已在此提交上通过；产品构建输入仍为96fd5ae。

## 运行入口、接续接口与停止边界

代码入口为 `agent/tool-broker.ts`、`research-workflows/pi-analysis-job.ts`、`kernel-runs.ts` 和 `AgentAnalysisPanel.tsx`；合成联调入口 `tests/agent-cycle/windows-pi-analysis.test.ts`，实际窗口入口 `node tests/agent-cycle/electron-windows-pi-analysis.mjs`。窗口验证使用已有构建，创建独立临时合成项目，接收方显式为本地合成 HTTP；其虚构测试凭证不代表真实账号。

后续团队阶段需沿用现有 plan / approval / analysis Attempt 契约、父 fence、完整 SourceRef 与累计预算，显式绑定具体成员和 task，再核对消息/产物接收方范围及同一执行所有者。**当前工具授权和绑定主动拒绝团队分析，本轮没有实施团队分析或其他 Host。** 不自动接续该阶段、真实调用、采集、自动化、平台扩展或发布。

用户原有 `progressive-brief.test.ts` SHA256仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，未暂存；参考资料、历史报告/安装交付和真实研究项目未修改。Windows 文件符号链接沿用既有夹具入口与普通权限真实断言；公共门结束后同一入口恢复/清理均退出0，`.tmp/pi-analysis-symlink-restore.log` 为marker_restored，`.tmp/pi-analysis-symlink-cleanup.log` 为cleaned。授权的单任务实施、联调、桌面构建与验证均已结束；剩余全目录lint债务明确保留，不自动扩展为团队分析或其他阶段。

# 2026-10-09 Windows 独立 Pi 团队执行与安装交付：历史记录

**本阶段团队工程闭环和 Windows 本次安装态门通过；完整 pnpm verify 和公共门未通过。真实外部模型按用户要求跳过，调用为0。** 从实际 HEAD 257b132 与第一阶段产品提交 0425caded840bd54d0d6130f3f10a6325757eff3 增量实施，本地预览包已经交付。没有公开发布、生产更新、新 Host、跨平台验收或团队任意代码分析。

最终安装包中的产品提交为 **aca9e4257e2c9990ba7bd4e332be895d6122f81a**，tree **d17c5dde23913c0ba4ca56e821aad8687bea0816**；主团队接线提交为7741958528d1de37e4b3730df4906e0915b796ae。其后收口只整理验证代码和本记录，apps / packages / scripts 的产品与打包代码没有后续差异。

## 实际新增能力

- 固定 Windows Pi 0.99.1 / Node24.13.0 / windows_lpac_brokered_v1 的受管多步执行接入已有 TeamExecution、ToolBroker 与 RequestBroker。每个参与者使用独立真实 Pi 实例、任务上下文、任务身份和 checkpoint；请求、工具、消息、候选、用量归属于同一父 Run 下的具体任务。只批准已经验证的固定 Windows Pi，其他 Host 的团队组合继续拒绝；没有内嵌运行时替代外部 Host。
- 并行分工、独立首轮后讨论、有界开放协作沿用既有调度、依赖、独立首轮屏障、消息交付和进展检测。每次请求使用当前公开团队投影，发送前冻结非权威快照并重核实际授权、正文和来源。独立首轮隔离彼此结果，讨论后保留不同判断，不以共识替代完成。消息接收方仍必须覆盖发送方材料上下文；合成 worker 初次实际读取不同来源，但公开讨论范围明确覆盖父任务获准的两份材料，没有降低来源规则。
- 团队共享请求、工具、并发、时限、token 保守预留、网络字节和候选总预算，子任务请求上限进一步限制，没有各自领取完整父预算。累计预算和首次授权截止在继续与重开后保留。
- 成员失败、预算停止、取消与关闭会清理所属执行实例并结算成员状态，不遗留“运行中”。暂停结束当前进程，核验并明确继续时创建新实例；未知请求保持不确定，禁止重发。依赖等待和用户等待分别展示，恢复只派发已核对且允许继续的任务，不自动继续、不重复候选。
- 方向修改或排除材料派生既有未扩大授权；旧目标结果保留为执行历史，不能进入新目标候选。增加材料、接收方、工具或预算仍需要新的范围确认。真实研究决定只经用户与 Kernel。
- 现有 AgentTaskPanel / AgentHostPanel 选择随包独立 Pi 与三种协作方式，显示总授权、真实任务与等待原因、公开消息和分歧、来源候选及停止原因；候选进入既有 Review，保持待定，未增加同义采纳确认或消息复制要求。
- 追加无 DDL 的 migration036，最高项目格式36，基础/最低可读 Kernel 仍25。036标记 managed_host 团队实例以拒绝旧 writer；冻结034、035未改写。旧项目、备份与恢复入口沿用既有实现。
- 修正真实 Pi 管道的 HTTP 完成竞态：Pi 可能在 HTTP EOF 前读到 SSE [DONE] 并请求下一轮。pi-fetch 现在在父管道确认完成前保留有界响应，在清除前一请求与 abort listener 后交付正文；仍有16MiB上限，断流保留 unknown，没有自动重试。确定性回归先得到 first-read / next-error 的 RED，修复后 GREEN。最终 pi-fetch.cjs SHA256为 **8f8e8bca06d59a0ab8e9cc3a702df395a118bb9b4b15b5dd8f2ab89522cdc928**；pi-managed.mjs为8d040d80156e3a30137842d8d1942700c7fc7d1830aef5562c89465aa3075f61，两者均进入归档与安装资源清单。

## 验证结论与证据

| 检查 | 结论与实际范围 |
| --- | --- |
| 真实独立 Pi 团队工程 | **通过**：.tmp/windows-pi-team-fixed-final.json 为9/9，无跳过。分别验证 parallel / independent / open、总预算、单成员失败、取消、暂停、排除材料后明确继续、关闭重开后明确继续。真实 ProcessHostRunConnection + HostRuntimeAdapter；外部 Host 的内嵌回退直接报错。合成服务按各参与者实际工具结果与消息响应。 |
| 直接关联边界与恢复 | **通过**：管道/预算/固定 Host 边界5/5，.tmp/windows-pi-team-pipe-race-green.json；生命周期与恢复16/16，.tmp/windows-pi-team-cleanup-repair.json。单 Pi 完成、断流、取消、截止4项通过，另外8项由过滤未执行，.tmp/windows-pi-team-single-compat-final.json，不能记为12项通过。 |
| 既有团队语义与收口 | **通过**：类型整理后的团队语义11/11，.tmp/windows-pi-team-helper-final.json。新增预算清理回归从旧类型入口移到已受检的 windows-pi-team.test.ts，固定 Host 负控补显式 fixture 核对；补测2项通过、13项过滤，.tmp/windows-pi-team-own-regression-final.json。自身合成协议/团队/受管边界 lint零错误零警告与 Agent 测试类型检查通过，.tmp/windows-pi-team-own-final-{lint,types}.log。 |
| 公共门 | **未通过**。正式命令在77419585执行：生产lint和14项类型检查通过，public-unit444/444；agent-cycle492通过、6失败/498，无跳过，.tmp/windows-pi-team-public-final/。失败是2项资源清理、1项未来schema负控、3项真实Pi竞态；已修复并用上述直接关联检查验证，没有改写原失败报告或声称正式全组已重新通过。 |
| 公共门剩余段 | **396/396基础测试通过，命令整体未通过**：保留官方检查顺序的剩余段实际完成，.tmp/windows-pi-team-public-remainder-completed.log。来源/旧发布夹具/发现/schema/syntax/仓库/文档链接检查完成后，shape仍被上一阶段 release/windows-local-preview-20261007/public-unit.json 中负控测试名称的 mustache 字样阻断。该历史报告未修改或移走，检查器未放宽。架构、仓库与公开历史另行检查退出0，.tmp/windows-pi-team-final-{architecture,repository,history}.log；不冒充整条公共门通过。 |
| 完整 pnpm verify | **未通过**：最终 .tmp/windows-pi-team-verify-closure.log，停在全目录lint，**13,322 errors + 558 warnings =13,880诊断**，后续串联步骤未执行。本阶段新增辅助类型和清理回归自身诊断已收掉；现存全目录债务未做无关清理。此前失败日志保留，不把它们重标为通过。 |
| Windows 本次安装态平台门 | **通过**：最终 pnpm verify:platform win32 x64 --pi-team-installation-stage，退出0，.tmp/windows-pi-team-20261009/platform-accepted-final/windows-pi-installation.json。该门绑定最终安装器、实际安装收据、源码/锁/格式/资源身份、验证脚本及合成协议字节，并执行下述使用闭环；它是本阶段选定的安装态门，不声称全平台发布门通过。 |

Windows文件符号链接沿用已准备夹具与系统实际批准结果，正式public-unit444组包含普通权限真实断言。结束后用同一辅助入口核验并清理，.tmp/windows-pi-team-symlink-cleanup.log 为marker_restored / cleaned，没有junction、mock或跳过，不重复请求同一权限。

## 最终独立安装闭环

- 实际NSIS安装到 .tmp/windows-pi-team-20261009/install-accepted/installed，使用独立profile和合成项目。原有 .tmp/windows-stage/platform-44bcfaf/installed 的3个程序文件、2个快捷方式和2处完整注册值在安装前保护、安装后恢复并逐项相同，previous-installation-final.json为passed=true。安装收据只证明真实安装完成，native wizard交互未另立证据；团队验收由后续实际安装程序执行。
- 最终报告 .tmp/agent-cycle/windows-pi-team-ui-dnpnae/report.json 为passed=true。独立首轮的协调者+两个worker完成 **28次成功流程请求、3个任务、5个候选**；worker分别读取两份来源，判断为partially_supported与insufficient，通过定向question / critique补证，协调者真实读取两份最新候选并保存双来源、未决分歧的汇总。汇总经既有“进入审议”成为draft Review，正文仍保留两方判断，未自动采纳。可信范围确认取消时0请求。
- 另有 **5次取消流程请求和6次执行中关闭流程请求，合计39次**。两个场景都在真实read_source结果后保留在途未知状态并关闭socket。使用产品关闭窗口入口而非显式取消关闭任务；重开保留任务、消息、候选、draft和unknown，成员没有运行中状态，未重发请求；所有所属子进程已退出。运行程序的PATH / HOME / profile与开发环境隔离，Pi来自安装resources，核对140个固定Pi资源，产品不依赖开发源码、缓存或全局Pi；验证驱动与本地合成服务仍是独立测试设施。
- 真实安装窗口完成中英文×浅/深/高对比、1440/1100桌面宽度、200%文字、键盘和长内容路径，有41张实际窗口截图和6项appearance记录。目视复核最终新增参与者、消息、选择/完成/Review/停止状态；未变化的范围和恢复页面布局复用本阶段前次有效实际安装检查。没有假进度或生成式页面截图。
- 复制上一版schema34合成项目到新的验证目录，在新安装中实际创建完整备份、升级36、保留4个旧Run、恢复schema34备份并重新打开升级36。原schema34副本数据库字节相同。恢复的OS确认响应由测试明确注入并记为test_injected_os_dialog_response，存储操作走产品维护服务。实际上一版安装 fcdbc5b9c271fa89aee2c4c52cc0e503aba62fa7 拒绝新36格式，拒绝前后数据库SHA256相同。未触碰真实研究项目。
- 最终安装首轮 qDuheo 的团队与draft已完成，但新增Review文本断言的label定位失败，原报告保留；只修正为实际textbox定位及新增关闭请求计数，最终dnpnae完整闭环通过。没有重新打包相同产品或删掉失败断言。

## 本地预览交付与剩余条件

工作目录下最终交付为 **release/windows-local-preview-20261009/Sestina-0.3.0-g10.aca9e425-win32-x64.exe**，**180,361,965字节**，SHA256 **a279cbd5b88fced54797cc5cc6a2b9de44e53a629940108d48bf1cf40f22fc3b**。对应上述aca9e425产品提交和d17c5dde tree。名称Sestina Local Preview、appId org.sestina.desktop.localpreview；安装器和主程序Authenticode均实测NotSigned，unsigned candidate仅作本地预览，update.roots为空。

同目录有candidate-manifest.json（SHA256 **c33eeb16dec19b9a793e01d6f9b9a1e3038cf869d2eff41788f2a564b61a9831**）、SHA256SUMS、blockmap、unsigned-core.tar.gz（SHA256 **b69a063116ec6fd3498e3c18f9b5a5880c20db47522f846dfe2adeb877cf350b**），以及实际安装、团队窗口、归档和旧安装保护证据。最终核心881个条目的path / size / SHA256逐项符合清单，桥接资源与产品源字节相同；四项校验和与复制后的交付文件一致。同一已核验条目集确定性重压缩得到同一核心SHA256，本阶段没有另做独立机器重建，不将此结果说成NSIS外壳逐字节可复现。临时77419585交付仅移到本阶段.tmp留存，旧20261007交付原样保留。

**剩余条件**：公共门的历史shape阻碍及全目录lint债务仍在，正式完整公共门尚无本阶段最终全绿结果，因此不具备完整公共/发布门验收结论。真实外部模型继续按用户决定跳过，不要求为收口新增真实调用；真实Pi+合成服务只证明工程接通，不证明科研判断正确或多Agent优于单Agent。未签名、未发布、未启用生产更新。

用户原有 progressive-brief.test.ts 的SHA256仍为5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd，未暂存；参考源码、已有安装、历史交付和真实研究项目保留。达到本阶段本地交付范围后停止，不接续其他Host、平台、发布、更新或新功能。

# 2026-10-08 Windows 独立 Pi 受管多步研究执行：历史记录

**本阶段 Windows 合成工程闭环通过；完整 `pnpm verify` 和公共门均未通过，具体既有阻碍见下文；真实模型按用户要求未验。** 本阶段从实际 HEAD `4f29bebc57c43bdc00c9bf93a94a315f441d1cd7` 增量实施，按本次用户授权替代旧阶段停止限制。主实现本地提交为 **`0425caded840bd54d0d6130f3f10a6325757eff3`**。已完成真实独立 Pi 的受管多步工具桥、累计授权预算、恢复和桌面产品路径；真实外部模型调用为 **0**，没有安装器、发布、其他 Host 或其他平台扩展。

## 实际能力与契约

- 保留默认单请求精确预览。新任务显式选择“受管多步 · 任务范围授权”后，使用现有 `delegated_task`；可信窗口展示材料版本、工具、接收方、请求模型、运行时/凭证身份和总预算，明确未来正文未逐字预审。模型身份仍是请求值，没有声称核验远端模型。
- 独立 Pi **0.99.1 / Node 24.13.0** 继续在既有 Windows LPAC/Job 子进程运行。固定 API 来自 Pi 源码 `d86654abb8862e201933517d6f1fce9f88dd117f`。自有 `pi-managed.mjs` 注册本任务获准的 `read_source`、`source_statistics`、`save_candidate`、`submit_opinion`，通过原受限管道交由 Sestina `ToolBroker` 执行；没有把 RPC 生命周期误当作父进程工具协议，也没有内嵌 Pi / 直接 Provider 回退。
- 0.99.1 的 `--no-tools` 同时禁止扩展工具，故只在明确多步模式使用 `--no-builtin-tools`、精确工具白名单、`--no-extensions` 加一个显式受管扩展路径。不开放 bash、任意文件、HOME、直接网络或子进程。扩展 SHA256 为 `8d040d80156e3a30137842d8d1942700c7fc7d1830aef5562c89465aa3075f61`；管道适配 SHA256 为 `0bd949e16fc9e2b02f45ad4f1a2a33ba312694de6e95a3f1aaa920ceeefdde51`。两者均纳入授权运行时摘要，复制后的实际字节再次核对。参考目录原件未修改；MiniMax 的禁用内置回退与工具注入、ZCode 的最终参数复核分别落实在白名单和发送/工具前复核中。
- Pi 自己继续模型/工具循环。`context_with_system`、`before_provider_request`、`message_end` 将公开消息、精确请求和明确工具参数接到现有 `RuntimeContext` 的 messages/checkpoint/afterTool 语义。每次实际发送都建立既有 provider Attempt，重新绑定最终正文、工具定义、持久工具结果、授权代次、方向版本、来源许可和运行身份。隐藏推理、SDK 错误正文、原始响应和密钥不进入持久消息。
- 请求数、工具数、候选字节、token 保守预留、网络双向字节与时间均属于整个任务。token 按请求正文 UTF-8 字节 + 已批准输出上限 + 协议余量保守预留，实际 usage 单独记录，不冒充 tokenizer 精确计费。安全的 `Attempt.payload.networkBytes` 记录累计网络观察；重复同值观察幂等，暂停/恢复不清零。任务时限从首次批准起计算并包含暂停，与已批准网络时窗取较短值，实际截止会终止无响应的在途请求。每次仅一个在途连接；不自动重试、预热、压缩或重开重放。
- 发送后不明仍为 unknown，迟到结果不能产生新候选。已知工具结果和候选按原调用 ID 复用；明确继续时从可核对的公开 checkpoint 恢复。旧会话凭证失效会拒绝执行，要求按现有可信配置入口重新配置与授权，不自动借用登录。
- 最高项目格式追加 **035 `035-managed-pi-task`**，基础/最低可读 Kernel 仍25。035只推进格式门，允许显式 `scope.managedPi` 和 provider Attempt 的可选安全网络计数字段，不改表、不改历史迁移、不重写旧授予。已同步解析、DTO/预算投影、迁移清单、备份恢复、资源清单与当前格式测试。旧34 writer 必须在写入前拒绝35。

## 验证与交付

- 真实 Pi 联调服务是明确标记的本地合成 OpenAI-compatible SSE 服务。先请求读取来源，再检查后续请求中的实际工具结果，随后统计、保存候选、提交意见，最后结束，共 **5次请求/4次工具/2份候选**；不是预先给最终答案。真实 Pi 的成功、明确恢复、请求预算、越权工具/材料、取消、会话撤权、任务撤权、方向变化、发送后断流和无响应截止均已定向通过。初始 scope / 工具禁用 / 字节累计负控的失败记录保留，未把初始失败改写为通过。
- 最终窗口报告 `.tmp/agent-cycle/windows-pi-managed-ui-Ikoc5Z/report.json`：**passed=true**，17张实际构建窗口截图逐一目视核查。成功任务5次请求，取消任务2次，合计7次本地合成请求；可信窗口取消授权时0请求。候选带真实材料版本/fragment定位，经“进入审议”成为 draft，未自动采纳。完整退出/重开保留该 draft 和取消任务的 unknown，无重放。中英文×浅/深/高对比、1440/1100宽度、长身份与来源、键盘、200%文字无水平溢出。保留默认 Chromium 图形及沙箱设置，未改变原 Python/Notebook 离线隔离配置。
- 桌面源码构建在 `apps/desktop/dist/`，固定 Pi 在 `apps/desktop/dist/windows-pi/`。`main.cjs` SHA256 **`f318e7e6d602a6978b22a167f4e2ada734479ab1cb6bbb500bfb5283bdd6c3fd`**；构建日志 `.tmp/windows-pi-managed-build.log`。运行时探针通过，见 `.tmp/windows-pi-managed-runtime.log`；现有 CJS import.meta / chunk-size 构建警告保留。
- schema33/34升级35、备份恢复、未来36拒绝、不可回滚旧执行账本的定向验证通过；`.tmp/windows-pi-managed-schema-final.json` 为16/16。实际旧安装 `fcdbc5b9`（schema34）拒绝新格式合成项目，数据库字节未变，见 `.tmp/windows-pi-managed-old-writer-bKYgA3/report.json`。当前桌面打包格式上限单项验证1通过，其余8项由过滤未执行，不计作9项通过。
- Windows 文件符号链接沿用 `scripts/mcp-state-symlink-fixture.mjs` / `test-mcp-state-symlink.mjs`。普通权限创建探测EPERM后，仅该固定合成夹具通过系统UAC创建；MCP断言普通权限 **4/4通过**，没有junction/mock/跳过。公共单元组结束后，由同一固定辅助程序核验并普通权限清理成功，见 `.tmp/windows-pi-managed-symlink-cleanup.log`。
- 最终 `pnpm verify:public` 实际执行至仓库形态检查，**未通过**。生产源码lint与14个项目类型检查通过；三份正式JSON报告为 public-unit **444/444**、agent-cycle **487/487**、foundation **396/396**，合计 **1327通过、0失败、0跳过、0 todo**，目录 `.tmp/windows-pi-managed-public-verified/`。新增多步测试文件12项（11项真实Pi执行场景、1项scope契约）及受管边界3项包含在本次Agent组通过结果中。随后 `scripts/check-repository-shape.mjs` 把上一阶段保留的 `release/windows-local-preview-20261007/public-unit.json` 中已通过负控测试名称 `8b. rejects {{ mustache }} templates in packaging` 识别为未展开变量，导致命令退出1，见 `.tmp/windows-pi-managed-public-verified.log`。该文件未被本次改动、未纳入Git；未改写旧交付报告、移走文件或放宽仓库/制品检查以制造通过。公共门失败后尚未执行的架构与公开历史检查已单独补齐，均退出0，见 `.tmp/windows-pi-managed-architecture.log` 和 `.tmp/windows-pi-managed-history.log`；这不把整条公共门改记为通过。
- 完整 `pnpm verify` 已实际执行并停在既有全目录 lint：**13,405 errors + 561 warnings = 13,966诊断**，日志 `.tmp/windows-pi-managed-verify.log`。本阶段生产源码与新增测试的定向 lint、类型检查通过；未清理无关历史测试债务或降低公共门。该命令未通过，不能宣称整套 `pnpm verify` 全绿。
- 用户原有 `tests/post-0.2/foundation/progressive-brief.test.ts` SHA256 保持 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`；未暂存。参考资料、用户安装及真实研究材料保持原状。

## 运行及第二阶段接入点

本阶段交付开发桌面构建，未替换上一阶段安装器。在工程根目录先设置 `SESTINA_PYTHON_BUILD_SOURCE` 为项目内已有 `.tmp/windows-execution/python`，再运行 `pnpm start`。研究任务 → 外部助手 → Pi入口探测与会话配置 → 选为执行Host → 选择“受管多步” → 选择材料/预算 → 保存任务 → 可信窗口批准范围 → 开始任务 → 候选“进入审议”。开发桌面如未自动发现，使用 `apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js`。合成复核可运行 `node tests/agent-cycle/electron-windows-pi-managed.mjs`，脚本自建本地服务及合成材料，不需要真实密钥。

第二阶段接入已落到 `packages/application/src/agent/hosts/managed-pi.ts`、`process-run.ts`、固定 `native/windows-execution/pi-managed.mjs`、原 `RequestBroker`/`ToolBroker` 和 `run-service.ts`。后续应从这些实际入口及本节的验证缺项接续，不重做S00、安装基础或导入源码包。真实外部模型、TLS/账号、远端token/费用、模型研究质量仍未验；按用户决定继续跳过，不以合成结果替代。没有授权继续其他Host、平台、通用代码工具或发布。

# 2026-10-07 Windows Pi Host 安装交付：历史记录

**本地预览安装包与本阶段 Windows 安装态验收通过；公共门未通过；真实 Pi 模型任务按用户最新决定跳过，未通过该项验收。** 本阶段从主工程第一阶段提交 `04d08db124329a70035ca209adf18c49bca2ac7b` 及接续 HEAD `4a778ca` 继续。授权仅覆盖必要编码、Windows 测试、独立安装、本地打包和提交；没有公开发布、生产更新、真实研究项目修改或其他 Host 接入。旧停止限制不再约束本阶段，但以下历史记录不作为新增能力已通过的证明。

## 产品与交付身份

- 最终安装包的产品源码提交为 **`fcdbc5b9c271fa89aee2c4c52cc0e503aba62fa7`**，source tree 为 `49c34aabf92d4ccca842c24744eb3f4af4bceb64`，版本 **`0.3.0-g10.fcdbc5b9`**。后续 **`39c46319609bef9e763ac98e99d7c941dd4cbc42`** 仅修正验收脚本、证据复用绑定与测试配置；再后的收口提交仅更新本状态记录，均不改变已安装的产品代码。
- 交付目录：`release/windows-local-preview-20261007/`。安装器 **`Sestina-0.3.0-g10.fcdbc5b9-win32-x64.exe`**，180351436 字节，SHA256 **`172a04e59bbc981b110b2abcc57fd6b3a9d12215a317a389fa0a74bff538671c`**。同目录含 `candidate-manifest.json`、`SHA256SUMS`、`unsigned-core.tar.gz`、blockmap、实际安装回执、Windows Pi 平台证据、Pi/离线分析安装态报告及公共测试结果。拷贝后逐文件复核摘要。
- candidate manifest SHA256：`ee4e5b4f168461eabf41e9ce412f67b08a50d1cb146d34712986a82924fe7ec2`；核心归档 SHA256：`bcc458fe065277910ed373d9d711a2b1780c6d7910600d949e6f930c31db903e`。核心归档全部 **880 项**与资源清单的路径、大小、摘要一致；对同一完整条目集确定性重压缩摘要相同。这是归档确定性验证，不冒充另一台机器的独立源码重建。
- 固定运行时：独立 **Pi 0.99.1 / Node 24.13.0 / Windows x64**，Pi 源码 `d86654abb8862e201933517d6f1fce9f88dd117f`；Node exe SHA256 `d14ba95cdce1ef7dc9ad3ac74949ca5db38b27378ee30f30a23cf26f9e875a11`；Pi 锁 SHA256 `4fa10fb8203078b595f6280105c26d8a92708f4a613138e48ca86b99f160a1e5`；pnpm 锁 SHA256 `d71d68154cc7f4f3a43fd83df586ff7bbd62d432203e0ca4c028e2bc9e289b08`。运行时清单 SHA256 `8245a530148e0d58d89bef03a05f6cb04e2e54aa10c545ffe23f077fbb154de1`，identity SHA256 `9697140e42add0b37689d610706ab95113fa8cf8bd9309d48790bbb1d32ecfa1`。
- Electron **44.3.0**；基础/最低可读 Kernel schema **25**，最高项目 schema **34**。本阶段没有追加新格式或重写冻结迁移。feature migration source SHA256 `fd7711f3bec721f4c1bf732b3e876769fb3c15823599a516ae76b05fa108797b`；基础 migration source SHA256 `1e340d485fe89d18cf00bd52bf054e3ab879320ed009d997fec36a5b18c1a660`。
- Local Preview 安装身份保持 `org.sestina.desktop.localpreview`。安装器与主程序 Authenticode 均实测 **NotSigned**，更新信任根为空；没有生产更新源、上传、发布或 Release。实际独立安装目录为 `.tmp/windows-pi-delivery-20261007/delivery-install/installed`。

## 本阶段实际新增与修复

1. 安装资源完整携带固定 Node、Pi、Jiti 的 `.cjs/.mjs`、必要依赖、LPAC helper、协议适配、锁与许可证。Pi runtime manifest 的 **140 项**全部校验；目录另含 manifest 自身，因此资源清单前缀计数是 141 项。修复 electron-builder 目录映射过滤 `node_modules` 的问题，使用明确逐文件映射；修复只收集 `.js` 导致 Jiti 运行缺失的问题。两处均由实际安装失败和定向 RED→GREEN 验证驱动，最终包不再依赖源码目录、开发 `node_modules`、缓存偶然文件或全局 Pi。
2. 安装版自动发现随包 Pi，界面显示固定版本、能力证据和运行状态，保留用户已有选择；缺失随包运行时不偷偷回退至全局 Pi。可信会话配置、原生密钥输入、任务外发预览、候选、Review 和重开沿用产品入口。未扩展 UI 设计或加入其他 Host。
3. 401/403 与其他接收方拒绝使用安全、可操作的错误投影。已发送且未能确认完成的任务仍为 `uncertain`、用量未知；Kernel 现在保留安全的 `host_authentication_rejected` / `host_response_rejected` 原因，界面提示重新核对接收方、模型和可信凭证。原始服务错误正文不进入用户错误或持久记录，不自动重试。最终真实 Windows Pi 六项定向闭环 **6/6** 通过，覆盖成功、断流、取消、撤权、进程退出及 HTTP401；报告 `.tmp/windows-pi-delivery-20261007/windows-pi-cycle-6case.json`。
4. 本包包含下文已有的 Launcher 共享窗口站 DACL 修复：不改动共享 WinSta0，保留每次执行的私有 desktop、LPAC 与 Job。原有用户安装的四个文件及两个注册表键逐项前后相同；证据 `.tmp/windows-pi-delivery-20261007/previous-installation-final.json`。新 NSIS 安装使用隔离测试账户，实际应用与断言仍在普通用户会话运行，未将应用或整套测试改为管理员运行。用户原有 `progressive-brief.test.ts` SHA256 仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，未暂存；参考目录与真实研究项目未改。

## 本阶段验收结果

| 验收项 | 结果与可核查依据 |
| --- | --- |
| 当前 Windows Electron 平台门 | **通过**。`pnpm verify:platform win32 x64 --pi-installation-stage` 最终退出0，日志 `.tmp/windows-pi-delivery-20261007/final-platform-gate.log`，证据 `final-platform-evidence/windows-pi-installation.json`。绑定实际 NSIS 成功回执、安装器/清单摘要、产品提交及验证提交；重新核验880项安装资源。仅复用同脚本SHA、同安装路径、同产品/运行时身份的本轮已过UI报告，没有用旧Python记录替代Pi。此项不等于完整公共门、正式发布或多平台验收通过。 |
| 安装态真实 Pi 合成闭环 | **通过**。`.tmp/agent-cycle/windows-pi-ui-tYmtud/report.json`，27张实际安装窗口截图。自动发现Pi0.99.1，无需填写开发入口；真实Pi/LPAC/受控出口完成候选与draft Review。主成功/取消/关闭场景3次请求，另有明确批准的本地401场景1次，**合计4次本地合成HTTP请求**；实际正文与各自批准预览一致。取消及关闭后重开保留unknown用量，无候选或请求重放；已完成候选/Review一致；认证原因重开后仍保留。所有进程确认退出。 |
| 受影响安装窗口 | **通过本轮相关检查**。中英文×浅色/深色/高对比6组，1440/1100宽度、长运行时摘要与配置标识、键盘、200%文字，真实窗口截图逐一目视核查，无横向溢出。使用安装版默认Chromium图形设置，没有禁用GPU或沙箱。未改动分析页面沿用既有外观证据。 |
| 离线代表任务与兼容 | **通过**。`.tmp/agent-cycle/analysis-isolation-ui-1IN2Um/report.json`，安装版实际离线Python分析、候选、待定Review及完整退出重开，模型请求0。上一版Local Preview真实schema33合成副本先从界面创建完整受管备份，再升级34、预览并恢复该备份、重开，3条旧运行记录保留；源DB SHA256前后均为 `26f807e31766fe7a7ca36cdb3bf8b939579d52499488d0255c7950596d57b5cb`。恢复测试沿用已有设施，仅OS警告对话框回复注入，报告明确记作 `test_injected_os_dialog_response`，界面动作、预览和生产身份复核/恢复路径真实执行。自动生成的SQLite迁移安全副本没有冒充完整受管备份。 |
| 旧writer拒绝 | **有效证据复用**。`.tmp/windows-pi-old-writer-VXyAXy/report.json` 的实际旧安装态 `44bcfaf6` 拒绝schema34，受测DB哈希再次核验未变。格式及拒绝路径未变；未重复32→33或修改历史迁移。已有Python/Notebook完整边界证据在未受影响处沿用。 |
| `pnpm verify` | **未通过**。首次全目录lint内存耗尽，且原入口可能扫描无关参考源码/临时产物；已将入口明确限定到本仓库源码、测试及配置目录，规则未放宽。稳定范围下实际命令停于lint，当次14140条诊断（13579错误、561警告），日志 `.tmp/windows-pi-delivery-20261007/verify-scoped.log`。随后修复本次Pi测试遗漏TypeScript项目归属导致的连锁类型诊断，该项目类型检查通过；仍有旧测试fixture规则问题，未以局部修复声称整条命令通过，也未开展无关全仓清理。其后typecheck/test/build阶段未由该命令执行。 |
| `pnpm verify:public` | **未通过**。本轮生产源码lint与14个项目类型检查通过；public-unit **443通过、1失败、0跳过、0 todo**，实际停止于Windows文件符号链接夹具缺失。日志 `.tmp/windows-pi-delivery-20261007/public-gate.log`，结果 `public/public-unit.json`。后续agent-cycle/foundation等步骤未由该次公共命令执行；定向6/6结果不替代整条公共门。DOCX二进制误判沿用既有修复，没有重复处理。 |
| 真实 Pi 模型任务 | **未通过：用户明确选择跳过**。在安装合成闭环通过后已提供API账号、官方接收方、模型、虚构两组数值、实际请求最多1次及输出/时间/字节限制的预览。用户说明没有OpenAI API key，并在确认当前安装版不能用ChatGPT Desktop登录替代后要求跳过。未读取其他产品账号、未填写真实密钥、未调用真实服务；**本阶段真实外部模型请求0次**。不得恢复调用或把本地合成结果改写为真实模型验证。 |

## Windows 文件符号链接剩余阻碍与恢复入口

`integrations/mcp/test/security-paths.test.ts` 已移除Windows跳过分支。先真实尝试创建文件符号链接；普通用户当前仍得到 **EPERM**。生产读取负控只有在真实文件链接存在后才运行：先证明外部合成SQLite可读，再通过链接项目要求 `project_state_unavailable`，并保留项目路径、外部项目路径、数据库路径不泄露断言；目录junction、mock或统计口径变化均不能代替该项。当前缺少夹具，因此**尚未证明Windows文件符号链接越界的生产读取拒绝**。

固定辅助程序 `scripts/mcp-state-symlink-fixture.mjs` 只接受固定操作，不接受任意路径。目标唯一限定于 `.tmp/mcp-state-sqlite-file-symlink-negative-control-20261007/`，链接为 `project/.sestina/state.sqlite`，目标为 `outside-project/.sestina/state.sqlite`。创建/核验/清理包含路径、类型、目标身份与内容摘要检查；不递归删除，不修改开发者模式、长期策略或全局安全设置。可重复普通权限测试入口为 `node scripts/test-mcp-state-symlink.mjs`。

已为仅创建/清理该固定夹具提出一次必要UAC授权申请，尚未得到答复，未执行UAC。只有取得该项授权后，才以受限固定参数运行辅助程序创建/清理；**实际MCP读取与断言始终在普通权限下运行**。保留此验收阻碍，不将环境失败写为产品负控已通过。该项权限与用户已要求跳过的真实模型调用是独立事项。

本阶段达到可执行的本地安装交付点；整体仍为未通过验收（公共门与真实模型项状态如上）。源码和必要验证均已本地保存，不发布、不添加生产更新、不扩到其他Host/系统或科研质量比较。唯一接续入口仍为本文件；不重新做源码包完整性检查、三仓阅读或全仓审计。

# 2026-10-06 Windows 独立 Pi Host：第一阶段历史记录

**本阶段合成工程闭环通过；真实外部模型未验；完整公共门未全绿。** 本次新授权明确包含项目内独立 Pi 准备、Windows 受控通信、认证、候选、Review、恢复、必要工程验证及本地提交，在此范围内替代旧 S10 停止及源码接入限制。以下旧日期章节只保留历史证据，不再代表当前 Host 缺口。

开工实际 HEAD 为 `0219f0b34a50f4331e9479cc16ac482c9b71798e`，未回退。受测实现与测试已提交为 **`04d08db124329a70035ca209adf18c49bca2ac7b`**（`codex/source-integration-20261003`）；后续收口提交只更新本记录。用户原有 `tests/post-0.2/foundation/progressive-brief.test.ts` 的 SHA256 仍为 `5d27e56cfc9fe0568be49c55cfc7ee1cc775188aab1e86c067878d9ae70c00bd`，未暂存；全部未跟踪参考资料及参考源码原件保留。

## 同日浏览器闪退根因修复（2026-10-06）

Chrome、Edge同时出现GPU进程USER32初始化失败及连续重启后的主进程退出。实际WinSta0 DACL中两条AppContainer授权可映射到遗留的`Sestina.Run.b91decb1dda54aa6aa3e6cad7c99a22d`、`Sestina.Run.74384eadd9f1463b8c8bc603b539f56b`配置。只移除这两条授权后，原交互窗口站中的Chrome立即恢复；随后两浏览器均通过15秒存活、真实窗口、页面调试接口、GPU/renderer进程和无禁用沙箱参数检查。两份遗留配置已精确删除；浏览器用户资料未重置。证据支持该共享窗口站残留为本机故障的直接触发因素，不能据此确定遗留来自哪一次具体测试或中断。

`Launcher.cs`已移除共享窗口站DACL的`StationGrant`读改写及恢复逻辑；每次运行的私有desktop、LPAC和Job隔离保留。新产物实际通过Node LPAC echo、Python USER32/GDI32/私有desktop/DC探测，以及文件读写、子进程、loopback网络隔离和取消负控；运行前后WinSta0原始DACL SHA256完全一致。新的exe与identity已同步至桌面快捷方式实际指向的`.tmp/windows-stage/platform-44bcfaf/installed/resources/native/windows-execution`、`apps/desktop/dist/windows-execution`和`.tmp/windows-execution`，三处校验一致。新源码SHA256为`08812e6ef354a1fb1e4803d9168d629b0be63df8f6fa16eedb579da602de98b7`，exe SHA256为`c5cb542d956f4891013e1ae697eb6986a04a78fabc580932e53a36e97d03ade4`。

本机恢复备份及检查结果位于`D:\Codex work\浏览器闪退修复_20261006`，部署副本各自有旧exe与identity备份。此次只修复本机现有入口及源码，历史发布安装器未重新打包，不应将其视为已包含本次修复。下文真实外部模型未验、完整公共门未全绿等原有状态保持其原证据范围；本次不将局部回归改写为全项目验收。

## 固定运行时与准备入口

- 独立运行时为 **`@earendil-works/pi-coding-agent` 0.99.1 / Node 24.13.0 / Windows x64**。项目内入口是 `runtimes/pi-windows/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js`，配套 Node 是 `runtimes/pi-windows/node.exe`。入口选择、无模型 version/help/RPC 探测、协议、认证 recipe 与能力声明使用同一版本。参考快照0.87.0与既有嵌入式 Pi 没有充当此独立 Host。
- 可重复准备：在项目根目录运行 `node scripts/prepare-windows-pi.mjs`。脚本使用精确 `package-lock.json`、npm ci、禁用依赖安装脚本，优先复用项目缓存；没有全局安装、修改 PATH 或升级无关依赖。2026-10-06已从固定锁再次实际准备成功（`.tmp/windows-pi-preparation-final.log`）。运行时、缓存、合成状态均不入 Git；准备脚本、锁、来源信息和许可入 Git。
- Pi 发布包对应源码提交 `d86654abb8862e201933517d6f1fce9f88dd117f`，来源为 `https://github.com/earendil-works/pi`；精确 npm tarball 与 integrity 记录在准备脚本/锁和生成的 `runtime-identity.json`。Pi MIT 许可保留在 `runtimes/pi-windows/PI-LICENSE`，Node 许可随项目内准备产物保留，各依赖许可保留在其安装目录。
- Node 官方固定 ZIP SHA256：`ca2742695be8de44027d71b3f53a4bdb36009b95575fe1ae6f7f0b5ce091cb88`；实际 Node 可执行文件 SHA256：`d14ba95cdce1ef7dc9ad3ac74949ca5db38b27378ee30f30a23cf26f9e875a11`；运行时锁 SHA256：`4fa10fb8203078b595f6280105c26d8a92708f4a613138e48ca86b99f160a1e5`。缓存中的 Node 也必须匹配固定可执行文件摘要。
- 唯一上游代码适配为 `scripts/lib/windows-pi-runtime.mjs` 中有来源与哈希保护的 `sestina-readonly-settings-1`：LPAC 不可变设置读取不再创建写锁，任何持久化写入仍显式失败。原 chunk SHA256 `b858ce2c4ddbfa1594142e39d7b6ebce328010e116c08db9663602cd26171425`，适配后 `3d4fc00d57c62b78f9cb5f007beb39b3e6879afff3d3cdb5810c8d035d50fcf1`。没有修改或伪造 Pi RPC 事件、结束事件、Provider 解析或模型结果。

## 实际执行、授权与持久格式

- 复用现有 Kernel / Run / TaskGrant / Broker / HostRuntimeAdapter / 候选 / Review。Windows 新身份为 **`windows_lpac_brokered_v1`**；Pi Node 进程在已有 LPAC/Job 边界内运行，仅有任务快照、必要运行时及双向管道。没有网络 capability、磁盘写权限、子进程权限、真实 HOME 或继承秘密。Python/Notebook继续使用原离线配置。没有专用账户、全局防火墙/证书/开发者模式改动或普通用户裸 Host 降级。
- `pi-fetch.cjs` 只把真实 Pi Provider fetch 送入受控管道；它不是隔离保证，隔离由 LPAC 提供。主进程 `WindowsFetchBroker` 复核实际参数、固定 Pi system/cwd 包装与批准任务，移除已核验的本地包装后只发出用户预览过的精确 HTTP body。TaskGrant 保存 `outboundRequestHash`，发送前再次核验授权代次、来源、配置身份与凭证 lease。目标仅为官方 `https://api.openai.com` 或显式标记的 `http://127.0.0.1:端口` 合成服务；单请求、DNS固定、TLS核验、拒绝重定向，限制传输字节、时间与输出预算。
- API 密钥通过主进程拥有的独立可信窗口输入，研究窗口没有密钥接口；仅留在当前项目会话 lease，Pi只得到占位值，撤回/关闭会话即失效。配置绑定实际 Pi 版本、运行时摘要、接收方、请求模型、凭证归属和授权代次。没有读取 Codex、Antigravity 或其他产品的登录数据。订阅登录不在此实现中，不能把 API key 接入写成订阅能力。
- 界面区分入口缺失、隔离不可用、认证未配置、可运行和失败；失败会清除过期安装身份。公开流式输出、正常完成、失败、取消、发送后结果未知、迟到事件与用量未知均保留明确语义。关闭重试、压缩/后台预热和自动续跑；不收集或保存隐藏推理。接收方成本、保留策略及实际模型身份仍为未核验。
- 最高项目 schema 由33追加至 **34**，迁移名 **`034-windows-pi-host`**；没有改写033及以前迁移、表结构或既有数据。Windows Host execution 为 **2.0.0**、凭证归属为 **`sestina_parent_lease`**；旧 Linux execution1.0.0保持原语义。Kernel解析、授权、读取、备份恢复和UI投影一致，不借用Linux标识。真实旧安装态 schema33 writer已拒绝打开新项目，前后数据库字节相同。
- 实现参考只读到相关调用链：ZCode最终参数复核和任务归属、MiniMax Windows通信/取消/失败处理、Pi实际RPC生命周期和Provider重试行为。没有搬入第二套调度器、会话库、默认工具或遥测。

## 有效证据与范围

| 检查 | 最终证据与实际结果 |
| --- | --- |
| 原生执行、真实 Pi、Kernel闭环 | `.tmp/windows-pi-final-native.json`：**21/21通过**。含真实LPAC Node网络直连/文件/HOME/环境/子进程拒绝、授权撤回、取消、资源限制、异常退出、断流未知、备份恢复、重开不重放，以及真实Pi约100KB批准上下文的单次SSE请求。另有明确标记的合成helper控制帧测试，不能冒充Pi协议证据 |
| 实际桌面Pi闭环 | `.tmp/agent-cycle/electron-windows-pi.json`、`windows-pi-ui-9GcBv1/report.json`：**通过**，19张实际窗口截图；选择项目内入口→无模型探测→可信配置/掩码密钥→完整外发预览的取消与批准→真实Pi→候选→Review草稿→完整退出重开。服务实际收到的唯一请求body与批准预览深度相等，无重复候选或研究自动决定；最终清理确认子进程退出 |
| 最终构建身份 | `.tmp/windows-pi-final-build.log`，`apps/desktop/dist/main.cjs` SHA256 **`e8eaa849e99faafd4d52df4d231fcd14e01cd2ecefaaa5defdaf4832f15b068a`**；上述最终Pi与分析桌面验证使用该构建，没有生成安装器或发布制品 |
| Python/Notebook受影响桌面回归 | `.tmp/agent-cycle/electron-analysis-isolation.json`、`analysis-isolation-ui-WJ0nNI/report.json`：**通过**，32张实际窗口截图；JSON/CSV Python及选定Notebook均真实离线执行，旧Notebook输出被忽略，候选/Review/完整重启不重复执行，32→34合成兼容副本升级及备份通过，原副本保留 |
| 受影响外观与交互 | 最终真实构建覆盖中英文、浅色/深色/高对比、1440/1100宽度、长内容、键盘、200%文字，无水平溢出；实际窗口截图经目视检查。当时桌面工程验证显式使用软件绘制参数，历史截图不外推硬件GPU验收；同日后续查明共享WinSta0中有Sestina.Run残留权限条目，清理后Chrome/Edge的GPU沙箱进程恢复，不能将旧现象归因为显卡驱动不稳定。生产图形配置未改，Chromium sandbox/contextIsolation/webSecurity仍启用 |
| 可信凭证与格式负控 | `.tmp/windows-pi-credential-final.log`：3通过（伪造发送方、畸形输入/撤回、仅Pi精确loopback配置投影）；migration/host-format定向7通过。`.tmp/windows-pi-old-writer-VXyAXy/report.json`：实际旧安装态`44bcfaf6`拒绝新格式且不改数据库；这不同于只重写旧writer算法的单元测试 |
| 相关修复回归 | `.tmp/windows-pi-final-negative.log`：14通过，含future-schema恢复；`.tmp/windows-pi-foundation-schema-final.log`：受34影响的2个文件12通过；最终帧处理lint、application类型检查和23个脚本语法检查通过 |

最终修复包含：正确限制合并读取中的每个管道帧而非整个OS读取块；保持未完成/单个超限帧拒绝，长上下文真实Pi先失败后通过；批准输出预算实际落到发出的max_tokens；迟到响应遇到已关闭管道时清理而非未处理异常；loopback配置与桌面状态解码保持一致。桌面验收脚本亦改为正常关闭并等待Playwright拥有的进程树，旧测试遗留进程已定点清理，不以提前写出的通过报告代替清理成功。

**公共门实际状态保留失败，不改写旧报告。** 稳定源码上已执行 `pnpm verify:public`（`.tmp/windows-pi-public-final.log`）：public-unit为443通过、0失败、1既有Windows文件符号链接跳过；agent-cycle为463通过、1测试失败、5因前置hook失败未执行。该命令实际停止于agent-cycle：连续三次原生探测的默认10秒hook超时，以及其他并行工程任务负载下CPU负控先触发wall-time。hook现按三次各15秒探测设置45秒上限；CPU/内存/wall-time断言与产品阈值没有放宽。停止其他重负载任务后的最终21项定向验证全部通过，其中包含这两个原失败文件。不能把此定向结果改写为整条公共命令已退出0。

单独执行的foundation首次394通过、2处旧schema33预期失败，合法更新为34后对应12项通过；没有声称重新全跑396项全绿。生产lint/类型、合同、固定来源与recipe、schema、文档链接、仓库结构、架构、历史审计已完成适用检查；新增npm缓存曾触发结构门NUL检查，缓存移至既有忽略的`.tmp/pi-runtime-cache/npm`后结构门通过，检查规则未削弱。完整公共门仍保留MCP `state.sqlite` 文件符号链接的Windows实际执行缺口；本轮看到该项继续跳过，沿用前阶段普通用户EPERM证据，没有重复尝试同一受限操作或开启系统开发者模式。

## 下一阶段真实调用条件

Windows独立Pi的实现与合成进程闭环已完成，不再保留“缺受控网络/认证/候选代码”的旧结论。下一阶段需用户自己提供可用的OpenAI API key与支持本次`openai-completions`配方的模型标识，在真实桌面明确选择官方接收方、检查上下文并批准真实调用；凭证仍只进入会话lease。真实账号、外部TLS/模型响应、实际用量/费用、订阅登录和研究质量均未验，本阶段真实外部模型调用为0。继续处理公共门的Windows文件符号链接环境缺口时保持现有门限。没有其他Host、其他操作系统验收或发布工作。

恢复实现入口：`scripts/prepare-windows-pi.mjs`、`packages/application/src/agent/hosts/windows-isolation.ts`、`windows-fetch-broker.ts`、`process-run.ts`、`packages/application/src/execution/windows-execution.ts`及`packages/application/native/windows-execution/Launcher.cs`。本地桌面构建仍显式设置`SESTINA_PYTHON_BUILD_SOURCE`指向项目内已有CPython3.12.10，再运行`node scripts/build-desktop.mjs`。工程证据保留在忽略的`.tmp/`，不包含真实账号或研究材料。

# 2026-10-05 Windows 执行与本地安装阶段：历史记录（当时部分交付，整体验收未通过）

本阶段以真实 HEAD `bddafc0` 接续，用户授权 Windows 后端、AnalysisJob、单一 Host 路径、必要测试、本地安装包及提交；不公开发布、不启用生产更新。2026-10-03 以下报告是历史证据，不再限制本阶段授权。原有用户修改 `tests/post-0.2/foundation/progressive-brief.test.ts` 和未跟踪资料保留。

- **代码完成的范围**：自有 Windows x64 LPAC launcher、标准库 Python 3.12.10 快照、AnalysisJob 生产接线、受影响 UI、本地预览安装与制品校验。复用同一 Kernel/Run/TaskGrant/Broker/候选/Review；没有新数据库或第二套运行状态。最高项目 schema 仍33，基础/最低可读 Kernel 为25；没有追加034。
- 原生边界为每次新 AppContainer SID、LPAC、挂起创建和 Job、专用桌面、恢复前删除临时 profile，再由现有授权 fence 复核后派发。受管输入/运行时只读，无网络 capability，环境白名单，不继承凭证，无子进程、磁盘写入或用户 HOME。Job/stdio 落实时间、CPU、内存、输出和取消限制；Windows 路径、ADS、设备路径、UNC、junction/reparse 边界拒绝。Python 内存输出 adapter 只负责四个受管槽，不是安全边界。没有建立专用账户、安装容器或修改全局防火墙/证书配置。
- **合成工程通过的范围**：合法窄任务、六项实际隔离探测、越界读写、环境秘密、junction、派发前授权撤回、资源超限、取消不误伤无关进程、异常后的部分产物和畸形输出拒绝。9项定向测试通过，其中7项含实际 Windows 原生执行，另2项为路径校验与明确标记的合成 helper 控制传输。后者验证“子进程报成功后 helper 异常退出”仍必须报清理未确认。真实 AnalysisJob→候选→重开均值9通过；已有 unknown/恢复/不重放回归保留。Windows 缺失预期产物测试显式配置真实后端，不把不支持平台的拒绝分支计作已执行。
- **安装态通过**：最终安装包在独立目录和全新 profile 实际安装启动，空项目经真实 Research Room 导入合成 JSON/CSV，再完成两条 Python 和一条显式 Notebook 分析、候选、待定 Review、关闭项目重开及完整退出再启动。完整账本没有重复执行、重复候选或模型请求；旧 Notebook 输出没有成为本次结果。独立合成兼容副本通过32→33升级，保留 v32 备份、原项目字节和原运行账本；这不是旧安装器升级或真实项目验收。
- 本阶段 Windows 桌面门 `verify:platform win32 x64 --execution-stage` 指向当前 Electron，实际退出0。原 loopback 入口保留为 `verify:platform:legacy-loopback`，旧410失败没有改名为通过。最终原生窗口32张截图及真实交互覆盖受影响分析控件的中英文、浅/深/高对比、1440/1100宽度、键盘、长代码和200%文字；修复了长代码填入后标签名称不稳定的问题。主窗口和原生确认窗均保持 Chromium sandbox、contextIsolation、webSecurity，0 renderer 网络请求。
- **Host 未通过，且仍缺代码**：按用户最新选择，不再接入 Codex CLI。只读发现 Antigravity 桌面2.17.0；PATH、常见 Pi 用户入口和官方 Windows `agy/bin` 未找到可用独立 CLI。桌面入口不等于官方 CLI 的 `stream-json`。当前 Windows Host 的受限网络/认证执行与真实 Host 候选链仍未接通，保留明确拒绝；不能写成“只缺凭证/只缺一次验收”。已询问是否允许在项目内准备固定版本独立 Pi，尚未收到该项答复。原 Codex/OpenAI 单次合成调用授权不自动转给其他产品/接收方。真实模型调用为0，缺少 Host 的合成负控不算真实 Host 成功。

本阶段实际源码与产物：主实现提交 `faed09a335e015af6311077313858b6ca639f645`；最终产品/构建源码提交 **`44bcfaf6c93e67e1ef55031d72c592266c8dae1f`**，tree **`37ed5e6de3c0b5493fd4d4390ce1fede9d3f0674`**。其后的收口提交仅保存定向测试加强和本状态记录，不改变安装器中的产品代码。用户原有修改和参考目录未暂存。

- 交付：`release/windows-local-preview-20261005/Sestina-0.3.0-g10.44bcfaf6-win32-x64.exe`，150872650字节，SHA256 **`ca5c94fbd8417320248e12f99f75fbb94dacc6f8060093d8fcb910c33d5ba10c`**。同目录提供 `candidate-manifest.json`、`SHA256SUMS`、`unsigned-core.tar.gz`、blockmap、`windows-execution-desktop.json`。拷贝后已复核字节和哈希。
- 名称/设置身份为 `Sestina Local Preview`，appId `org.sestina.desktop.localpreview`；实际测试安装在 `.tmp/windows-stage/platform-44bcfaf/installed`。安装器及主程序 Authenticode 均实测 `NotSigned`，更新信任根为空，无生产更新源、无公开发布。修复了旧查询器把 PowerShell 模块加载失败记为空签名状态的问题，空状态现在拒绝。
- 锁 SHA256 **`d71d68154cc7f4f3a43fd83df586ff7bbd62d432203e0ca4c028e2bc9e289b08`**；Node24.13.0、Electron44.3.0、CPython3.12.10、Roslyn/.NET-SDK10.0.400。清单 `packageManager` 表示项目声明的 pnpm11.16.0；收口时本机全局入口已是11.21.0，实际构建用 Node 调用锁定项目脚本与已有依赖，没有全局升级。Electron 使用校验版本后的本地已安装运行时，不重取 latest。
- 两次独立编译/独立 staging 的最终核心归档和全部条目逐字节相同，SHA256 **`1dfcca944bc8096e894d6f368a2d1cdbbcdc78d846d20cb905bcc93fe56f3c5c`**；不声称整个 NSIS 外壳逐字节可复现。最终安装态校验738个受管文件并核对源码/锁/schema/制品身份。

本阶段有效验证与剩余公共门：

| 检查 | 真实证据与界限 |
| --- | --- |
| 原生边界/Windows 分析 | `.tmp/windows-stage/native-final.json`：9通过；没有模型调用 |
| 分析隔离状态回归 | `.tmp/windows-stage/analysis-isolation-final.json`：17通过；无运行时默认准确拒绝，不冒充原生成功 |
| AnalysisJob | 公共门中13项通过；收口对 `F-REV-01` 单独启用真实 Windows 后端，1项定向通过，其他12项为筛选未执行，不冒充整文件新结果 |
| 桌面单元 / foundation | `.tmp/windows-stage/desktop.json`：24通过；`public/foundation.json`：396通过 |
| 最终打包/签名/制品负控 | `.tmp/windows-signature-final.log`：20通过；另有平台入口、DOCX正负控等已通过的定向证据 |
| 公共门实际命令 | `.tmp/windows-stage-public.log`：退出1。public-unit为441通过、0失败、1既有Windows跳过；agent-cycle为453通过、3失败。3个失败分别在上述17项和9项定向回归修复通过，原始失败JSON没有重写 |
| 其余公共检查 | 生产lint/类型、合同、固定来源/recipe、schema、文档、仓库结构、架构、历史检查已执行；受影响修复只重跑对应检查。DOCX二进制误判已用ZIP格式正控及文本NUL负控修复 |
| 最终本阶段 Windows 桌面门 | `.tmp/windows-stage/platform-44bcfaf/windows-execution-desktop.json`：通过，2026-10-05 08:32:44–08:34:45 UTC；3次真实分析、6组受影响外观、32→33合成升级、0模型请求 |

**整体验收未通过**：Windows 外部 Host 仍缺所选可执行产物、受限网络/认证接线和真实候选链；完整公共门仍缺 MCP `state.sqlite` 文件符号链接负控的 Windows 实际执行。普通用户创建该文件链接实测 EPERM；junction 和 LPAC 路径负控不能代替它。未通过删除跳过项、降低断言或改系统开发者模式取得通过。已经完成的安装态、分析、安全边界与归档结果保留；没有继续扩到五 Host、macOS/Linux 全验或真实科研价值验证。

恢复入口：`packages/application/src/execution/windows-execution.ts`、`packages/application/native/windows-execution/Launcher.cs`、`packages/application/src/research-workflows/analysis-isolation-windows.ts`，构建脚本 `scripts/build-windows-execution.mjs` 和 `scripts/lib/windows-python-runtime.mjs`。Windows 构建显式选择 `SESTINA_PYTHON_BUILD_SOURCE` 指向已有 CPython3.12.10。原生测试使用当前本地用户正常令牌；Codex 自身的沙箱账户不能替代实际用户的 LPAC 能力验证。源码和测试产物、UI失败轮次、最终运行与截图均在忽略的 `.tmp/windows-stage/`、`.tmp/agent-cycle/analysis-isolation-ui-*` 保留；它们不是公开发布物。

# 2026-10-03 主工程源码接入与运行状态修复：历史接续记录

本轮范围是接入2026-10-01源码、修复确定未执行的状态记录、纠正直接相关测试的平台假设，以及完成本地验证和提交。用户本次授权在此范围内替代历史“停止于S10入口”限制；不实现Windows新隔离后端，不调用真实模型，不生成安装器，不公开发布，不做多平台或科研价值验收。下方有日期的报告保留原时点、源码和证据范围。

## 源码身份与主工程关系

- 主工程原基点：`950e1321a0f2e79d32235a1f5743fbfabe1240b2`；本轮分支：`codex/source-integration-20261003`。
- 输入声明源码提交：`e630708693b954a768c68f01538d127a3aa12d1a`；源码tree：`75e2ae39ff56e5c95cce7f0dbb8bddcabd744315`。身份依据为原交付包的SOURCE-IDENTITY.json、MANIFEST.json；输入包没有Git历史，不把声明的提交伪造为本地主工程祖先。
- 真实增量接入提交：`5eb578bf083c270ead0fa9ef8e5e18aa6321a26e`，父提交为上述主工程基点。接入183个差异文件，全部1531个源码index blob及完整Git tree与输入身份一致；清单SHA256记在该提交正文。
- 状态记录和Host配置修复提交：`5dc206508498d15d054607274ade5ab19fd9f9cb`；Host安装/真实平台测试修正及本轮受测代码提交：`34eb48ca74a0f90d4c48ea99e5f3bb83813df5ce`。其后的本轮收口提交只更新本文件，运行代码与测试继续复用该受测提交。
- 输入源码、可选证据、参考源码目录、原Git历史及主工程独有资料均保留。接入清单不包含用户修改的`tests/post-0.2/foundation/progressive-brief.test.ts`；其原始字节保持一致，本轮提交不暂存该文件或用户资料。

## 当前实现

- `analysis-backend.ts`在构造结果时只在实际提供证据的情况下包含`executionEvidence`。确定隔离边界不可用会记录`not_executed`、具体原因、null退出码、无统计输出；不再因显式undefined触发Kernel的`invalid_record`。Kernel严格序列化与数据校验没有放宽。
- `AnalysisJobService`的既有observe→settle→候选持久化路径可以保存上述结果及`analysis-result.json`、复现包。Run完成表示候选交付完成，实际执行状态仍为`not_executed`。发布中断时重开复用同一个已settled结果，只补候选发布，不重算、不重复候选。
- 已执行但结果在durable observation之前丢失仍进入`uncertain/operation_unknown`。同会话及重新打开都拒绝重跑，保留账本且不捏造候选；确定未执行的修复不改变这条保护。
- Host配置逻辑测试通过可信主进程端口显式注入Linux/x64身份；模拟身份不成为Linux隔离证据。生产默认读取真实OS/架构，Windows/macOS及Linux/arm64仍在原生确认和凭证输入前明确拒绝。配置撤回、旧授权失效、凭证lease清空、并发编辑、会话/导航代次及晚到凭证继续覆盖；测试等待中的拒绝Promise立即接入可核对结果，消除未处理异常。
- 接入源码的Host安装夹具按本机平台选择原生文件头、npm平台包和路径分隔符；Windows用真实目录junction验证规范路径与越界拒绝，无需开启系统开发者模式。8192文件上限夹具分批创建，数量和拒绝断言不变。真实Host进程/通道测试在Linux/x64保留隔离成功断言，在不支持的平台验证凭证未获取、输入未发送、无DNS或上游连接；没有跳过这些用例，也没有注入伪造的OS隔离成功。
- 最高项目feature格式为33，基础Kernel和最低可读版本仍25。033为已交付的Host执行元数据格式门；本轮修复没有新增持久字段，不追加034、不修改冻结的026–032迁移。最高32的旧程序不能写入33项目。Windows固定可信统计、仅导出仍可用；Host与任意代码隔离仍无对应安全后端。

## 本轮验证

本轮Windows/x64，Node 24.13.0、pnpm 11.16.0，受测代码提交为上列`34eb48c`。本次原失败回归、定向修复与重开检查后，在源码稳定时执行完整`pnpm verify:public`和`pnpm build`；不重复用历史Linux证据代替本轮执行。

| 检查 | 本轮实际结果 |
| --- | --- |
| public-unit | 439项：438通过、0失败、1项既有Windows跳过 |
| Agent-cycle生产入口回归 | 446项全部通过、0失败、0跳过；未报告未处理Promise异常 |
| G1–G9 foundation/application | 396项全部通过、0失败、0跳过 |
| 独立node:test评分器/证据审计 | 14+10项通过，独立计数，不冒充Vitest或真实模型证据 |
| 生产lint、全部生产类型检查、Host测试类型检查 | 通过 |
| 合同/schema、旧源码/recipe身份、文档链接、公共仓库检查 | 通过 |
| 架构边界检查 | 通过；因公共门在结构检查退出，单独补完未执行的该检查 |
| Git历史检查 | 单独补完并通过：217提交、1个根、194个tree、3498个blob，0失败 |
| Windows桌面源码`pnpm build` | 退出0；实际生成主进程、预加载、renderer、受管MCP/Node companion；未生成安装器 |
| 完整`pnpm verify:public` | **未通过，退出1**；仓库结构检查命中下述既有参考资料问题 |

三组Vitest共1280项通过、0项失败、1项既有跳过。完整公共门仍为**未通过验收**，具体阻碍是：

1. `scripts/check-repository-shape.mjs`的文本NUL规则未列入DOCX格式，扫描了主工程原有未跟踪`DOT/`验证资料中的`synthetic-packaged-body.docx`。已核对它是ZIP容器；该脚本相对原主工程`950e132`没有改动。原资料保留，没有通过删除DOCX、移动资料或改变公共门规则取得通过。
2. 原主工程已经存在`integrations/mcp/test/security-paths.test.ts`对Windows的`state.sqlite`文件符号链接负控跳过。公共门的`assertExecutedTests`要求零跳过；对本轮报告单独核对仍返回`target_tests_incomplete`，因此即使上述结构问题被解决，也缺少此项Windows验证。没有改动该旧测试、降低断言或把跳过计为通过。

关键证据保留于主工程忽略目录`.tmp/integration-20261003/`：`public/`三份最终测试JSON、`verify-public.log`、`public-counts-final.log`、`desktop-build.log`、`architecture-final.log`、`history-final.log`。原失败分别保留在`public-first/`、`verify-public-first.log`、`windows-targeted-before-syntax-fix.*`、`host-platform-before-filelimit.*`及RED日志，未重写历史结果。源码验证前后的1531个已跟踪文件原始字节汇总SHA256均为`16803c65f2e3c71d73adeda332338cc51423d0a566b0b7cafaa60e6e24e68e5c`；锁SHA256仍为`d71d68154cc7f4f3a43fd83df586ff7bbd62d432203e0ca4c028e2bc9e289b08`。用户原文件逐字节核对一致，本轮生成的构建/证据均未提交。桌面构建的原有包体积与CJS/import.meta警告仍可见，退出0不等于安装态或真实Host验收。

2026-10-01 Linux公共门1273项及上轮Windows构建继续属于各自历史证据，不计为本轮通过。本轮在Windows明确拒绝不支持的Host执行，合成依赖注入和平台拒绝断言均不成为真实Linux隔离证据。

## 下一阶段位置

继续从本分支主工程和本文件接续，不再从输入包或验收副本开第二主工程。源码接入、状态修复、候选/重开保护和桌面源码构建已经有本轮证据；整体公共门尚受上列两项既有问题阻挡，不可标为全门通过。下一阶段按用户选定目标处理现有剩余条件；真实Host/账号/模型、Windows/macOS安全隔离、新安装器及平台验收没有因本轮代码合并升级为通过。带日期的Linux制品和one-shot矩阵仅作为各自历史证据与工作单，当前判断以本节为准。

# 2026-10-01 Agent 代码接续：历史交付状态

用户将本轮收口范围明确为代码实现，不要求真实账号/模型/安装态验收。当前源码在已交付 d36adff4 基础上补齐 Linux 受限 Host 执行、内存凭证配置、请求模型和授权绑定，以及新格式033保护；最终公共门与桌面源码构建已通过：2026-10-01 Linux x64，1273项 Vitest通过、0失败、0跳过；这不代表真实 Host/账号/模型或新版安装态验收。详细实现、范围和证据边界见 [本轮代码接续](AGENT-CODE-CONTINUATION-20261001.md)。

下方2026-09-30及更早章节是原时点证据，不是当前代码仍缺失的声明；旧安装包未随本轮源代码自动更新。

# 2026-09-30 Linux 接续：历史交付状态

本轮范围 W12/W13/W14/W20/W24/W25/W26/W27。输入基点950e1321a0f2e79d32235a1f5743fbfabe1240b2；独立分支codex/dot-sestina-linux-20260930；五包与只读解压快照保留。下方2026-09-27及更早记录保持原时间和范围，不是本轮验收结果。

## 完成程度

**本轮有实际增量源码、Linux受限分析闭环和本地桌面候选，但没有完成全部八项的全部目标。** 四个外部Host的原生工具/文件/网络执行边界尚未完成，独立Pi的隔离账号接入仍缺实现与现场条件；这些是真实缺口，不仅仅是“缺一次测试”。相应生产能力保持关闭或受限交接。科研真人价值和真实模型未获本轮调用授权，未评估。

- W12：ChatGPT desktop、Codex app、Codex CLI身份分开；选择/授权/候选/恢复接到真实协调器。CLI协议与无模型探测已有证据；桌面本体可控接口与CLI原生执行约束未验收。
- W13：Antigravity协议、流边界、累计/delta用量、取消不确定性与候选链已实现并合成验证；原生文件/网络边界与真实Host运行未完成。
- W14：独立Pi专用无工具分支、配置/进程身份、调度与候选已实现；实际CLI未安装，新的隔离profile不自动获得用户订阅。隔离认证接入及真实调用仍未完成。
- W20：Linux x64受限Python与明确选定Notebook可见单元真实执行，输入只读、网络/子进程/线程禁止、固定输出槽、资源/取消/产物检查；固定统计和仅导出仍独立。JSON/CSV/Notebook从真实Research Room→原生批准→候选Review→重开通过；其它OS后端未实现/未验收。
- W24/W25：Claude Code/Grok Build精确协议分支、能力卡、权限拒绝、候选与用量生命周期已实现；未知原生执行约束保持关闭，未将模型API冒充Host。采用数据仅按来源/统计口径记录，不混排用户规模。
- W26：独立上下文AI审查、可重现反例、修复回归和四类科研价值评价规程已提供；不是独立人工认证，真实模型/真人时间与优越性结论均未评估。
- W27：仅本地未签名候选，无生产更新源。已真实生成Linux x64 AppImage；实际安装态/公共门与最终文件见本轮证据索引，不能外推Windows/macOS。普通FUSE启动缺libfuse.so.2，与无FUSE的extract-and-run结果分开记录。

## 实现与修复

继续复用同一Kernel/AgentScope/Grant/Run/预算/候选/Review/Receipt；没有第二个调度器/数据库。迁移032为新增持久契约版本门，基础Kernel25与既有026–031不重写。最终执行点复核授权/epoch/来源；重开不重发未知请求。

本轮修复包括：产物额外字段违反严格接口；自选代码exit0却无产物；清理失败错误终态与残留进程；取消后已知用量丢失；Pi错误/重试混流与批帧丢失；无运行时open/close竞态；真实并发打开迁移检查锁冲突；只读MCP错误拒绝当前schema与live WAL；不同分析Run的送审幂等ID碰撞。每项原失败与修复证据保留，未降低断言或删除负控。

打包修复保留Chromium sandbox，拒绝上游AppRun不安全降级；显式never-publish加空发布配置；已知Vite/Pi/TypeBox及native组件许可补齐，MPL对应源码随附。上游canvas缺完整构建锁/SBOM导致的原生依赖完整溯源限制仍需补齐，不能据此宣称可无条件公开再分发。

## 本轮最终证据

- 最终运行/构建/测试提交 **53d83a29b5562d41e8a6f465b7248bd7218d5a4e**，tree **f48e76786656a38a9da73e1ff5c6663a604a007d**；锁文件SHA256 **d71d68154cc7f4f3a43fd83df586ff7bbd62d432203e0ca4c028e2bc9e289b08**。后续文档汇总提交与该运行提交分列，交付清单核验两者只有明确文档差异。
- 完整 **pnpm verify:public**（final-public-008）实际2026-09-30 18:08:34–18:19:56 UTC执行，退出码0、前后源码与锁不变：437项public-unit、273项agent-cycle、396项foundation，共 **1106项Vitest通过，0失败/0跳过**。另有14项评价评分器测试、10项采用/证据分类node测试，均通过，独立计数。生产lint、类型、合同/schema、文档、仓库、架构与历史门通过；原945为历史Windows数，不计入本轮。
- 最终本地 **0.3.0-g10.53d83a29 Linux x64 AppImage** 已生成。SHA256 **0b4a304eeca70790b77bb9e90bf8d6418594df27c9752e3c3b8cacc4124467f4**。从该确切制品运行7组安装态流程、24项桌面测试、5个切换检查、独立进程创建/重开/重复启动、JSON/CSV/Notebook候选Review与PDF/DOCX真实解析；0 Provider请求。67项应用资源与6个AppRun策略负控另列，不冒充真实模型或人工确认。
- 两次独立staging/重新构建的最终unsigned-core.tar.gz逐字节相同：**e32780554de37c9e904fed65682014a61389c5fb26c5756d4d6cad3a095ad421**。这不声称整个带时间戳AppImage逐字节可复现。
- 普通FUSE启动实际失败：缺libfuse.so.2且原生桌面环境无/dev/fuse；诊断程序返回0不等于AppImage返回0（实际子进程为1）。同制品extract-and-run及解出AppRun保持沙箱并通过。密钥库加密/真实旧凭据迁移不可用，OS dock注册未验收，未冒充通过。
- 原始失败包括旧平台归档门410、并发迁移检查锁、当前只读MCP、跨Run送审幂等冲突、Linux测试定位/npm路径、依赖脚本分类、许可相对链接等均保留。已修复问题有针对性与最终回归；旧平台门不通过重新开启退役writer“修好”。
- 封存运行提交53d83a29的原样源码ZIP（SHA256 74e2221a3d76e1b68354d905d2d587963d819574e3f9219657b1ce0cd5996c05）已在新目录独立解压、正常冻结锁安装、桌面构建及32项针对性检查通过；5个命令退出0，0源码字节变化，1484个依赖符号链接未指回开发树，禁止Git向父目录回退。没有在副本里再打策略补丁。9项依赖Git历史的制品夹具未计入无Git源码ZIP通过数。该运行源码验证与随后文档汇总后的实际交付源码ZIP分开标识；最终交付ZIP的独立解压/复验及SHA由随包最终归档清单绑定，不拿内部ZIP替换交付件。

完整34需求/8工作项/44规格保留稳定ID。当前规格验收30项pass、5项not_run、9项blocked、0项fail/0项not_applicable；这不等于8项工作包整体全部完成。实现状态与验收状态分列于one-shot/traceability.json、requirements-and-tests.md；未完成条件见one-shot/remaining-work.md及followups/。阶段记录在交付/S05、S07（仅W20补齐）、S10、S11，为有时间/来源的快照；最终分发成员清单决定交付字节。

本候选未公开发布、未签名、无生产更新源。项目源码Apache-2.0与随包依赖的GPL/LGPL/MIT/BSD等条款分别保留；精确对应源码随附不等于所有组合许可、重链接与原生SBOM已获认证，公开再分发仍需相应审查。安装和权限说明见LINUX-CONTINUATION.md。

---

# 下一研发周期接续入口

## 当前研发：S08/S09（2026-09-27，已完成本轮本地验收）；停止边界：S10

本轮授权按 W17 → W21 → W22 → W23 连续实施。唯一工作树仍为本仓库，从 S07 `5d9ab5adf4bea33286ba9d59eebc02c6903508cf` 创建 `codex/agent-cycle-s08-s09`。原有未跟踪资料与 `progressive-brief.test.ts` 保持原状。下方 S07 及更早记录为历史证据。

### S08：上下文、研究分支与增量复核

- 入口仍为 `pnpm start` → Research Room → 研究任务。新任务可以分别选择读取哪些已确认记忆、哪些正式约束、是否允许外发、是否允许提出长期记忆候选，以及确定性裁剪或模型摘要。原生可信确认显示完整范围；旧 Grant 不增加 context 权限。记忆被拒绝或未选择不妨碍批准材料任务。
- 候选可经“预览研究记忆候选”保留真实 Agent/Run/候选身份、目标 hash、来源 revision/digest/locator 和生成方式。保存只是提出候选，仍由用户通过已有确认、修改、停用、遗忘入口治理；Agent 不能伪造 direct_user 或自行确认。记忆默认 private/never_send，确认使用和允许外发分别办理。
- 实际 RequestBroker 在每次请求及发送边界检查目标、材料、正式约束、来源隐私和 Grant，保存实际发送的 ContextBundle、使用/排除原因及压缩记录。当前目标、已批准约束和源定位保留；工作记忆与模型摘要明确不具有正式研究权威，不因多次重复变成事实。独立模式首轮不读取其他 Agent 派生记忆；跨项目按存储和授权隔离。
- 确定性裁剪有输入/输出 hash、字节数及删减说明，保留已观察来源与未知状态；模型摘要及一次有界重试走同一 RequestBroker 和父 Run 预算，单独记录 context_compaction 尝试。预算不足或无法满足上下文上限时暂停，不绕行调用另一模型。模型语义质量仍未作真实 Provider 验证。
- 研究分支绑定开始前的正式快照、材料版本、目标假设、Run 和创建者。两种解释可以分别生成同名候选，身份和来源不互相覆盖。比较显示 base/current/candidate 的段落及结构、正文、引用、方法、隐私冲突；正式稿前进后须重新对照当前版本。
- 部分采纳先将所选段落合入当前正式稿，保留未选段，再经现有受管材料、append_revision、Review 和原生用户确认提交。长正文保存在受管候选中，Review 引用身份与 hash。每项保留 pending/committed/conflict/not_submitted 和 Receipt；重复请求复用原结果，部分成功后只重新准备冲突项。放弃分支保留已提交回执，不删除被正式成果引用的材料。
- 影响预览从 SourceRef、Review/Receipt、分析 manifest、记忆和分支重建结构关系。来源版本变化为 stale，隐私/权限失效为 blocked，目标/约束/工具身份变化为 needs_review，缺少依赖为 unknown；不自动宣布结论错误。固定分析复用还核对输入、方法参数、实际执行和结果身份，W19 自然语言规则变化保持保守重筛。
- 用户选择需复核项后只创建待批准的新任务，其材料范围收窄到选中依赖，继续沿用已有授权、运行服务、总预算和 Review。相同计划去重，结构循环明确阻断；没有自动后台重跑。遗忘首先持久保存隐私事实，再同事务隔离当前和历史 Grant、上下文、checkpoint、消息、候选、记忆和分支；已发送/消费/未知账本保留，不伪称撤回外部内容。

### S09：备份、恢复、受限救援和迁移

- **031-research-continuity** 为当前新增迁移，在同一个项目 SQLite 中保存分支及增量事件；没有引入第二数据库。Agent context/记忆来源/请求快照/continuity 行采用严格版本化解析，校验项目和关联身份；公共 MCP 仍只读。
- 可写打开旧项目先在副本中迁移、验证，再在维护和写入锁下切换，保存旧数据库和中断日志。重新打开可判定地完成迁移；未来 schema 拒绝写入，旧 Grant 的身份、期限和范围不扩大。原始升级备份纳入隐私副本清理。
- 研究任务内的“活动任务备份”停止新派发，等待运行和分析到达可核对边界，再关闭写入会话、生成数据库/Brief/受管材料与候选闭包的一致备份并重新打开。已发生但不能确定结果的请求保持 unknown；重开不联网、不重放。备份包含记忆、分支、影响记录、Grant、运行和分析清单；不包含凭证和全局 Host 账户。
- 恢复继续严格校验当前项目身份、schema、文件 digest、privacyHash、agentRecoveryHash 和 continuity 账本。较新的消费、未知请求、方向、撤销、遗忘和分支采纳不能被旧备份覆盖。本轮未实现不同历史的合并；有差异就说明原因并拒绝普通恢复，不弱化原保护。
- 设置中的“恢复与数据”支持备份预览、原生确认、处理中断恢复、分类诊断和最小元数据救援。损坏的数据库、材料、manifest、项目身份、未知隐私和未来版本分别报告。在独立受管目录输出已核实的结构/数量/hash，明确 metadataOnly=true、formalProject=false；不输出正文、候选内容或任意数据库 JSON，原件不变。
- 旧绝对路径只用于定位，不成为写入目的地；固定受管范围、digest、文件身份和 junction/symlink 检查继续执行。本轮 Windows 独立进程故障验证是现场本机证据；其他平台的文件锁、rename、fsync 尚未实际验证。

### 验证状态及22项用例入口

- **`pnpm verify:public` 完整通过，退出码0**：public-unit **376/376**、agent-cycle **173/173**、foundation **396/396**，共 **945项，0失败、0跳过**。生产lint、类型、合同/schema、文档、仓库和架构边界检查均通过；历史安全扫描覆盖接续基点HEAD的213个提交、3234个blob，无失败，不冒称覆盖随后生成的本地提交。机器报告在 `.tmp/agent-cycle/s08-s09-public-verified/`，完整日志为 `.tmp/agent-cycle/s08-s09-public-verified.log`。S07 的904项保持历史身份，不计入本轮结果。
- Windows 最终本地构建通过，记录在 `.tmp/agent-cycle/s08-s09-build-final.log`。本轮 Electron 44.3.0 / win32-x64 原生检查通过，包括 SQLite事务重开、Kernel草稿重开、真实ASAR程序副本、凭证加密和旧凭证迁移，见 `.tmp/agent-cycle/s08-s09-native-runtime.log`。构建保留既有分包大小和CJS material-parser入口警告，实际材料读取与两组桌面闭环已验证；没有改变原生依赖或进行发布打包。
- **实际研究连续性流程通过**：真实材料入口创建A/B、有来源记忆提议与用户确认、后续请求实际采用、两个分支同名候选独立保存、v1/base-v2/current三方冲突、只采纳第一段并保留正式第二段、已提交/冲突逐项回执及幂等重试、A/X失效与B/Y复用、未知依赖提示、仅A的用户批准增量任务、遗忘及再次重开。报告 `.tmp/agent-cycle/electron-continuity.json` 为 passed=true、errors=[]，最终完整流程20次本机合成请求，重开0新增请求。
- **实际恢复流程通过**：活动调用一致备份、终止独立Electron主进程树、重开暂停/未知且不重发、恢复预览和执行、较新消费保护旧备份、真实合成数据库损坏分类、独立目录元数据救援及原字节保全。报告 `.tmp/agent-cycle/electron-continuity-recovery.json` 为 passed=true、errors=[]，7次本机合成请求；救援不含研究正文。恢复/救援的OS确认对话框参数和默认取消按钮实际经过主进程，测试校验后注入指定按钮响应，保存于 nativeConfirmations；没有把该部分称作人工OS按钮点击。任务/记忆/Review的HTML可信窗口实际点击确认。
- 两组真实构建窗口均覆盖中英文、浅色/深色/高对比、1440/1100宽度、长内容与键盘。连续性另在200%文本下检查真实三方比较和逐项采纳列表，无横向溢出；恢复200%诊断、救援声明和长路径清单已在同一已保存合成项目定向补查通过，未重跑模型/备份/崩溃，见 `.tmp/agent-cycle/electron-continuity-recovery-visual.json`。截图为 `.tmp/agent-cycle/continuity-*.png`，主代理已实际查看确认回执/冲突项、三方比较、遗忘阻断及隐私未知救援。分支原因本地化收尾另经客户端类型和组件lint验证，随后最终构建及完整连续性桌面流程通过。所有模型输出仅用于工程合成验证，不证明真实模型研究质量。

| 计划用例 | 生产路径证据入口及边界 |
| --- | --- |
| W17-T01 来源优先 | `research-context.test.ts`：有来源的冲突记忆带 non_authoritative 标识；材料和正式权威保持 Kernel 管理，不自动接受模型解释 |
| W17-T02 跨项目隔离 | 同文件：同主题另一个项目无法读取/发送私有记忆；旧 scope 无新增权限 |
| W17-T03 遗忘传播 | `context-privacy.test.ts`：当前及历史 Grant、消息、checkpoint、候选、派生记忆和分支；发送/消费事实保留 |
| W17-T04 压缩预算 | `research-context.test.ts`：实际 RequestBroker 模型摘要长度重试耗尽父预算，暂停且留存尝试；与确定性压缩分别记录 |
| W17-T05 旧记忆失效 | `research-context.test.ts`、`context-privacy.test.ts`：目标/方向、来源版本/隐私及独立首轮资格复核，旧历史保留归属 |
| W21-T01 三方冲突 | `research-branch.test.ts`：v1 候选对照正式 v2，显式确认冲突后生成当前预览 |
| W21-T02 部分采纳 | 同文件：只合并选段、保留未选正式段、真实 append_revision/Receipt；长段落完整保存 |
| W21-T03 分支隔离 | `electron-continuity.mjs`：不同 Run/分支生成同名解释，实际核对复合身份、正文blob/hash、来源版本及第一候选未被覆盖 |
| W21-T04 遗忘后分支 | `context-privacy.test.ts` 和恢复隐私测试：旧分支、运行副本及备份不能复活已遗忘来源 |
| W21-T05 部分失败 | `research-branch.test.ts`：一项已提交、另一项冲突，保留 Receipt、拒绝旧预览、重新准备未提交项；同意图重试幂等 |
| W22-T01 局部变化 | `dependency-impact.test.ts`：仅 A 变化，X stale、B/Y reusable、无依赖记忆 unknown；增量草稿只含 A、未自动运行 |
| W22-T02 结构/语义 | 同文件：来源修订 stale，目标含义变化 needs_review，不直接判定研究错误 |
| W22-T03 隐私失效 | 同文件及 `context-privacy.test.ts`：来源遗忘阻断复用，digest 相同不能取得授权 |
| W22-T04 缓存身份 | `analysis-job.test.ts`、`dependency-impact.test.ts`：实际分析输入/参数、目标、模型/工具身份变化重新检查；不凭标题认定复用 |
| W22-T05 循环抑制 | `dependency-cycles.test.ts` 及影响测试：版本化结构环、相同计划/新请求去重，用户审批前零自动执行 |
| W23-T01 活动快照 | `active-backup.test.ts`：两个活跃执行均已有候选且调用在途，一致备份后 unknown/暂停、重开零新增请求 |
| W23-T02 迁移崩溃 | `recovery/agent-migration.test.ts`：独立进程在 staging/迁移031/验证/旧库移走/新库落位五点终止；真实 WAL 发送事实与恢复切换中断 |
| W23-T03 遗忘恢复 | `context-privacy.test.ts`、既有 `workflow-privacy.test.ts`、`recovery/recovery-boundaries.test.ts`：隐私差异拒绝恢复，隐私未知只救援元数据 |
| W23-T04 未来 schema | `recovery/recovery-boundaries.test.ts` 及存储/恢复既有回归：拒绝推定身份与隐私权威，不降低版本 |
| W23-T05 损坏救援 | `recovery/recovery-boundaries.test.ts`：数据库、材料、manifest、项目身份分类，独立受限输出，原字节保全 |
| W23-T06 跨平台路径 | 同文件及恢复既有路径回归：Windows junction 拒绝、受管相对路径/digest 约束；不冒称其他平台现场通过 |
| W23-T07 升级权限 | `recovery/agent-migration.test.ts`：旧 Run/Grant 逐项一致、无 context 默认权限；恢复/迁移不调用网络 |

参考仅采用已指定源码中的机制：ZCode runtime-task registry 的任务/generation 归属；MiniMax compaction 的尝试与输入身份、usage；Pi 分支来源及 checkpoint 边界。分别落在现有运行归属、`request-broker.ts`/`context-service.ts`、`kernel-branches.ts` 和恢复校验中。没有复制完整 runtime/harness、引入参考目录运行依赖或新会话数据库；内嵌 Pi 仍为0.87.0。

验收结论：**S08与S09通过本轮Windows本地工程验收**。生产行为已由针对性回归、完整公共门、实际构建桌面闭环及独立进程故障证据支撑。恢复采用严格历史相等策略，不提供不同消费/隐私历史的自动合并；受限救援不等于恢复完整项目。实际图像检查完成，本轮创建的临时Electron执行者已退出，合成项目与日志留在临时证据目录，不进入提交。

停止边界为 **S10 入口**。S05 外部 CLI 受管模型执行与 W20 任意 Python/Notebook 隔离执行仍未通过验收；其他平台的锁/rename/fsync和真实Provider语义质量未验证。未进行真实收费模型调用、私人材料外发、Host 安装升级、全局系统修改、长期后台任务、GitHub 推送或发布。

## 历史研发：S07（2026-09-27）；当时停止边界：S08

本轮用户明确授权连续完成阶段 A（W18、W19）和阶段 B（W20），覆盖此前 S07 入口限制。唯一产品工作树仍为本仓库；从 `909b82cd127ecd1d2ef5dae32f5fe1c8fcfb94c3` 创建 `codex/agent-cycle-s07`，没有切换旧工作树，没有修改原有 `progressive-brief.test.ts` 或未跟踪参考资料。下文 S01–S06 保持历史证据身份；本节是当前事实入口。

### 产品入口与能力

- 启动仍使用 `pnpm start`，在 Research Room 的“研究任务 → 科研工作流”选择“论断核查”“资料筛选”或“研究分析”。复用现有材料版本、原生任务授权、内嵌 Pi 0.87.0、运行账本、预算、候选导出和 Review；没有第二个调度器、数据库或正式写通道。
- **W18**：选正文和来源、抽取并编辑论断位置及引用映射、标记缺原文/映射不确定，然后批准任务。六种核查判断与执行状态、人工状态分别保存。正文位置采用片段内 UTF-16 offset；引用必须精确匹配实际批准读取范围，核心层附入不可变来源版本与 locator。明确区分关联、因果、范围推广与相反证据，证据不足不能推导为已经证明没有效应。元数据修正、正文建议、核查结果可分别选择进入 Review；模型不能直接改正式稿。
- **文献交换**：支持 BibTeX、RIS、CSL JSON 导入和标准导出，保留原条目、稳定 ID、引用键、冲突及版本关系。同格式导出保留原文，跨格式保留共同书目信息；完整导入 JSON 保留原文及冲突。Crossref/Crossmark 默认关闭，经独立原生确认只发送选定 DOI/题名，固定接收方、无重定向和自动重试。发现线索、未检出和失败分别呈现；未检出不证明没有更正。不读写 Zotero 数据库，没有 Word 排版和自动全文获取。
- **W19**：用户确认对象、时间、地域、材料类型及纳入/排除规则，再按批准材料进行预筛。纳入、排除、待人工、不可读和重复候选分开；纳入/排除/重复结论要求读完该项全部批准片段。字节相同、完整规范化内容相同及题名相近关系分开，全部原件保留。批量裁定有原生选中项预览、理由、版本及逐项结果，相同请求重试复用既有记录；撤回追加历史而不删除原件。
- 选择旧筛选任务后，六个规则字段语义未变且材料版本/范围完全相同的结果可带原候选归属复用；任一规则字段变动则将所有选中项视为可能受影响并重筛，不猜测自然语言规则的局部影响。规则编号更新本身不假称重新阅读。旧人工理由保留原 Run，不悄悄迁移为新裁决。independent 模式不复用旧结论进入独立首轮。已处理、未处理、未读、失败尝试、待人工和重复关系使用完整批次分母；无法把失败归到具体材料时显示未知。
- **W20**：不依赖 Provider 即可选择批准数据版本、变量、缺失/重复/分组规则、种子和数据字典，先查看候选代码及执行计划再确认。支持固定的可信描述统计算子，实际计算记录数、缺失、去重、总和、均值与分组结果。它只处理批准快照，无文件、网络或子进程接口，设输入、行数、组数、输出和时间上限；这是固定算子能力，不是任意代码隔离。
- 分析 Job 绑定输入 revision/digest、快照 digest、方法、代码、环境、后端、权限和预期/实际产物。结构化结果只能引用同执行归属的已观察 Job，核心层核对计算输出及 digest，不接受调用方自报执行成功。已知完成计算后的发布重试复用结果；崩溃后未知执行保留 uncertain，不重跑。取消只影响选定 Job。
- **任意 Python/Notebook 执行未通过验收**：本机没有已验证的隔离后端；未安装容器、启用系统功能或使用裸 Python 执行模型代码。`export_only` 交付输入、脚本、合法 Notebook、方法、环境和 manifest，明确 `not_executed`，不填伪造表格。固定统计的执行结果和 Notebook 未执行状态分别标记。导入 Notebook 的计数和历史输出都是外来未验证内容，不自动执行或渲染活动 HTML/JavaScript。
- 复现包为可受管导出的完整 JSON，含获准数据、来源、脚本、Notebook、方法、环境、实际 manifest 和已有输出；统计结果进入 Review 时保留实际数值、身份及 manifest。模型解释不是计算结果，也不自动形成正式研究判断。

### 合同、迁移与隐私

- migration **030-research-workflows** 顺延029，复用已有表及版本化 JSON 合同。工作流输入/结果为1.0.0，扩展工具限制为显式2.0.0；旧单 Agent scope、旧格式和旧预算身份继续按原合同读取，不静默扩权。公共 MCP 保持只读。
- 论断正文会进入工作流上下文，因此子任务必须保留每个论断正文片段及其外发权限，不能通过删掉正文材料来绕过外发限制。筛选仍可按材料分片；固定分析仅接受没有 collaboration 的本地单 Job。单个工作流对同一材料只选一个版本，拒绝模糊的多版本行身份；旧版本仍可在独立任务中复核。
- JSON、CSV、BibTeX、RIS、Notebook 除扩展名还做格式/大小/结构校验；候选仍写固定受管内容存储。来源正规化可能扩大结果，保存前按最终字节原子核对共享预算，不能依靠固定包装预留。完整产物与有界预览分开，普通文本和结构化长结果均可翻页。
- 元数据查询先保存固定意图，再保存派生结果；相同请求复用结果和原查询时间，并发请求只发送一次。只有意图没有结果时显示 `query_uncertain`，不自动重发；用户可以准备新的查询并重新可信确认。`metadata-query.test.ts` 通过真实 API 的合成 fetch 验证顺序/并发/重开、输入冲突、保存中断和网络失败。
- 派生材料用可选 `derivedFromCandidateIds` 绑定原材料候选；遗忘根源后，派生书目、导出、已登记派生材料、相关 Run、Grant、候选和 Review 内容均失效，备份恢复不能复活。正式历史与回执通过既有隐私通道保留必要身份；外部导出副本仍由用户管理。新迁移验证允许有真实遗忘祖先的派生记录重开，但拒绝没有遗忘证明的伪造状态。
- 仅借鉴本地 ZCode 的主要交付物/预览、MiniMax 的内容身份/原子保存及能力匹配/单次调用清理、Pi read/truncate 的分页范围。没有复制新的第三方实现或从未跟踪目录导入运行代码。MiniMax 参考后端仅注册 macOS，桌面网络策略不能用作 Windows 隔离证据；没有照搬。依赖与许可证闭包沿用原项目。

### 验证与18项用例映射

- **`pnpm verify:public` 完整通过**：public-unit 376、agent-cycle 132、foundation 396，共 **904 项实际执行，0 失败、0 跳过**。生产 lint、类型、合同、schema、架构、仓库形状、文档与历史安全检查全部通过。报告在 `.tmp/agent-cycle/public-s07/shared-public.json`，日志为 `.tmp/agent-cycle/public-s07.log`；sourceCommit 是本轮接续基点909b82c，检查针对提交前工作树，历史扫描覆盖该基点的212个提交，不冒称扫描了随后新增提交。
- 公共 Agent 套件完成后收紧了 W18 子任务正文片段权限及 W20 单Job范围。新增权限负控先出现2项失败，修复后 scope4 + task-grant2 + team-runtime10 共16项通过（4项新增，12项是权限变更后的相关复测）；Research 类型和该生产文件lint通过。主集成又核验了最终scope4与task-grant2，报告为 `.tmp/agent-cycle/scope-final-s07.json`。这些是补充验证，没有将重复执行累加到公共套件的904项中。
- Windows 最终本地构建通过；Electron 44.3.0 / win32-x64 原生运行检查通过，包括SQLite事务与重开、Kernel草稿重开、ASAR程序副本、凭证加密与迁移。证据为 `.tmp/agent-cycle/build-s07.log`、`.tmp/agent-cycle/runtime-s07.log`。没有进行发布打包、其他平台验收或远端发布。
- **实际 Electron 八项验收通过**：三条工作流、真实来源读取与结果保存、原生复现包导出、只采纳元数据的Review与正式回执、筛选排除/幂等重试/撤回、书目冲突、视觉和重开。最新完整运行完成六项功能，随后复用同一已保存合成项目定向完成视觉与重开尾段，未重复模型执行。报告为 `.tmp/agent-cycle/electron-workflows.json`（passed=true，errors=[]），14次本机合成响应，重开0新增请求；统计均值9、撤回历史与committed Review回执保持可查。
- 实际窗口覆盖中文/英文、浅色/深色/高对比、长内容与键盘。记录的CSS宽度为浅色/深色1440、高对比1100，200%文本无页面横向溢出；截图在 `.tmp/agent-cycle/workflow-*.png`。迭代修复了控件可访问名称和长文本换行；验收脚本使用实际窗口尺寸及公开Review ID，不以内部投影字段或未加载状态冒充验收。普通受限运行曾在页面初始化前因GPU子进程访问失败；授权本机会话验证成功，没有改变系统防护。

定向测试真实使用生产材料、ToolBroker、Kernel、Review和存储路径；模型响应仅为明确标识的合成数据，不证明真实模型语义质量。

| 计划用例 | 当前证据入口及范围 |
| --- | --- |
| W18-T01 存在不等于支持 | `research-workflows.test.ts` 与 `electron-workflows.mjs`：关联/因果边界、真实摘录及拒绝伪造定位；真实模型判断质量未验证 |
| W18-T02 缺页 | 同上：未提供原文和映射不确定分开，缺失范围保留，不能补猜页码 |
| W18-T03 更正线索 | `bibliography.test.ts`：合成更正、无记录、失败、固定路由及查询参数边界 |
| W18-T04 书目冲突 | `bibliography.test.ts`：同key、不同DOI、同DOI不同记录、原文往返和无静默覆盖 |
| W18-T05 部分采纳 | `research-workflows.test.ts`、Electron：只选择元数据进入Review，不夹带正文改写 |
| W18-T06 提示注入 | Electron 来源内指令 + 既有 `runtime-contract.test.ts` / `task-grant.test.ts`：真实工具和网络权限仍由Grant约束 |
| W19-T01 规则版本 | `screening-workflow.test.ts`：规则语义变更、来源版本、复用归属和旧人工理由 |
| W19-T02 标题漏召回 | 筛选生产测试和Electron：通过正文片段而不是标题产生纳入候选 |
| W19-T03 误去重 | 筛选生产测试：字节/规范内容/题名候选关系，保留不同来源和版本 |
| W19-T04 不可读与排除 | 筛选生产测试：解析状态与研究规则判断分开，不可读不能伪装排除 |
| W19-T05 人工撤回 | 筛选生产测试和Electron：逐项结果、重试、排除后撤回及原件仍在 |
| W19-T06 无采集授权 | 既有Grant工具边界与Electron：来源内指令不启动外部采集或定时器 |
| W20-T01 手算样本 | `analysis-workflow.test.ts`、`analysis-job.test.ts`：6→5条、重复1、缺失1、非缺失4、总和36、均值9；A均值3、B均值15 |
| W20-T02 Notebook旧输出 | `managed-output-import.test.ts`、`analysis-workflow.test.ts`：合法nbformat、外来未验证输出、活动内容不执行 |
| W20-T03 隔离与资源 | 固定算子资源/取消测试通过；任意代码读HOME/写正式项目/联网/子进程隔离验收未通过，因无受支持后端且未开放执行 |
| W20-T04 取消归属 | `analysis-job.test.ts`：取消一个固定Job不影响另一Job；任意代码进程树隔离子项未通过验收 |
| W20-T05 输入变更 | 真实CSV改变输入后总和56、均值14，执行身份改变；重开旧结果仍属旧版本 |
| W20-T06 依赖与网络 | `analysis-job.test.ts` 的完整未执行包与固定算子正控，无安装、无外部执行、无伪造输出 |

跨工作流另有 `workflow-output-budget.test.ts`（最终字节预算）、`workflow-privacy.test.ts`（派生材料、备份、遗忘、重开、清理）、`managed-output-validation.test.ts`（格式负控）及既有运行恢复和四模式协作回归。开发期在合成样本上验证生成 Python 与固定算子一致，并用官方 nbformat 4.5 schema 独立验证 Notebook；这些开发验证不属于产品任意代码执行证据。

验收结论：**阶段A的W18/W19通过本轮本地工程验收；阶段B的分析Job、固定描述统计实际计算、有效Notebook/脚本及完整复现包导出通过。任意Python/Notebook隔离执行未通过验收：缺少受支持后端和进程树、文件、网络、CPU/内存隔离的实际验证；因此不能宣称S07全范围通过。** 真实模型语义质量没有验证，Crossref/Crossmark默认验收仅用合成响应。没有付费模型、私人材料外发、全局环境修改、GitHub推送或发布。

停止点为 **S08 入口**。S05 外部 CLI 受管模型生命周期仍未接通，真实外部模型调用仍未验证；本轮未重做 Host、未实施长期记忆、研究分支、通用影响图、机会池或发布。

## 历史研发：S05/S06（2026-09-26）；当时边界：S07/S08

本轮明确授权覆盖此前“停在 S05”的限制，按 W12 → W13 → W14 → W15 → W16 实施，仅使用本工作树。实际接续 HEAD 为 a130491be10359a1667b08f048ce21d290fa368b（在 d0d1440 后增加交接核验），当前分支为 codex/agent-cycle-s05-s06。没有回退历史成果，没有进入 S07/S08。下文 S01–S04 的验收保持历史身份。

### 实现和能力边界

- **W12–W14 / Host 分层接入**：Research Room 任务入口可发现、选择、指定已安装可执行文件、执行无模型连接探测、断开及查看逐项能力。ChatGPT desktop、Codex app、Codex CLI 独立登记。三类 Host 均可通过明确会话绑定的 ContextBundle / ProposalEnvelope 与现有桥交接；新增本地上下文导出和候选 JSON 导入。未发现 Antigravity 命令只说明 PATH 未找到；允许明确指定入口，未全盘搜索或自动安装。
- Codex CLI 本机版本 **0.155.0-alpha.16.4**。安装版本导出的非 experimental JSON schema 核对了 initialize、thread/start、turn/steer 和 thread/resume 所用字段；experimentalApi=false。专用解析区分初始化/命令 ack/运行事件/审批/usage/中断终态；默认拒绝 Grant 未授权的任意 shell、文件写入和未知审批。中断 ack 和断连不当作终止证据。ChatGPT desktop 和 Codex app 不继承 CLI 生命周期能力。
- 独立 Pi 本机 **0.84.4**，内嵌 Pi 仍为 **0.87.0**。按本机包的 RPC 文档实现 JSONL、请求关联、prompt/steer/follow_up、clear_queue→abort、agent_settled 和精确 sessionPath 切换；切换取消是失败结果，agent_end 不是静止。隔离握手使用独立 HOME / agent 配置 / cwd / session 目录，禁用默认工具、扩展、Skills、模板和主题。仅管理本次创建的子进程。
- Antigravity 专用转换遵循官方 init / step_update / result 和 stdin user 消息；不发送其他厂商 control_request。每轮 result 不是会话结束；累计 usage 保留 conversation_id / num_turns，和 Pi 的 delta 分开。即时 steer/cancel 不支持时关闭这些能力，断连仍为 unknown。
- **外部受管执行限制明确保留**：本轮产品开放候选交接及隔离握手，外部 CLI 模型执行并未通过 Sestina 的受管调度启动；协议方法实现和合成测试不能等同于该路径已经接通。外部工具、网络、账户和留存不能套用内嵌 Pi 的权限结论。ContextBundle 与持久 Host task 明确 external_host / host-owned credentials / host_managed_unknown，外部候选、工具尝试和消息具有 task/agent 归属；外部用量无法观测时显示未知，不假记为零。
- **W15 / 多 Agent 调度**：同一 Run 的持久 Task、一个调度领导者和一份总账，分别管理协调者和 worker 的实际 Pi 循环、上下文、工具作用域、checkpoint、取消句柄。保留 single / parallel / independent / open；默认三位参与者，单 Agent 为一位，并行/开放可显式批准 2–8 位，独立首轮至少两位 worker、总计 3–8 位，一层派生。参与者数与 1–8 个在途模型请求上限分开。每次派发原子预留父总预算及 task 请求上限，不复制总预算。
- 任务具有目标、输入材料、输出合同、依赖、负责人、权限子集、请求上限、优先级和恢复点。依赖只引用已存在任务并拒绝自环/父任务环；worker 不能再派生或获得 shell。定向公开消息由受控 fence 绑定身份；模型不能冒充用户。消息分享核对整个发送者上下文是否属于收件范围，不能只靠自报引用绕过权限。独立首轮在 inbox / candidate 读取端隔离，完成首轮后才揭示。
- 用户可以调整当前 Run 方向、收紧材料、暂停或继续某个参与者/全队、调整优先级，或经 Review 处理候选。方向变更派生同范围 Grant，旧上下文/checkpoint/消息/候选不自动进入新方向；历史资料保留原归属。正式 Brief 和研究裁决仍由原 Kernel / Review / Receipt 管理。
- 相同 toolCallId 按 task+agent 隔离；执行、派发及结果观察再次校验尝试归属，不能借另一 worker 的尝试 ID 读取结果或结算。恢复重建每个实例的消息和 checkpoint，复用收到的响应和已保存候选。旧单 Agent schema1 继续读取，不默认授予团队工具/并发。输出完成要求所有团队任务合同和来源候选成立、没有在途预留；预算耗尽和未解决问题交付部分成果。单 worker 停滞与全队无新证据的重复讨论分别控制。
- **W16 / 实际 Research Room**：复用 AgentTaskPanel，拆出 Host 和会话室组件。显示任务/参与者/依赖/状态、定向讨论、争议过滤、来源版本、候选产生者和资源；新建表单在查看已有任务时收起，当前目标候选优先，完成后讨论可折叠。记录与成果摘要各有有界读取，历史页不会因刷新跳回最新；候选仍经既有 Review 的差异和逐项用户采纳。

### 契约、迁移和来源

- migration **029-agent-task-instances** 顺延 028，没有增加第二个数据库或新表；用于新 Task/AgentInstance JSON 合同。新执行归属记录 schemaVersion=2.0.0；协作范围显式 collaboration/1.0.0。旧 schema25/26/27/28 按首次使用既有懒迁移路径升级，不静默放大旧 Grant。严格 parser、API/IPC、投影、隐私清理和恢复版本入口同步更新。
- ContextBundle 增补 taskId、agentId 和 executionIdentity；ProposalEnvelope 保持绑定 bundle/session 的兼容入口，Host 不能自报任务归属，也不能用相同会话 ID 更换 Host 产品。候选进入 Review 时沿用实际产生者，外部 Host 不冒用内嵌 Pi 身份。Skill 权威源、生成副本和上一 bundle 的安装归属 hash 同步维护；最终 companion 已核对生成内容。
- 只借鉴 ZCode subagent port/runner、registry、message steering、tool policy，MiniMax coordinator/guard，以及安装版本 Pi RPC 文档的必要行为。本轮未复制新增第三方实现；保留此前 MIT Pi 窄循环、0.87.0 依赖和许可证闭包，不导入未跟踪参考目录。

### 已完成的验证记录

- 实际 Electron 合成完整流程已通过：真实材料入口保存 A/B → 用户批准 open、三位参与者、总预算 → 两 worker 读取不同材料、定向问答、补读和反例 → 用户暂停一个 worker 并限定只讨论 A → 关闭重开、明确继续 → 当前汇总只有 A，旧 B 留在历史 → 用户 Review 采纳关联性证据 → 重开查询任务、消息、候选、来源和回执。48 次本机合成响应；模型层明确合成，调度、读取、候选、权限和账本走生产路径。证据为 .tmp/agent-cycle/electron-team.json 和 team-*.png。
- 本机 Codex/Pi 的版本、帮助及隔离握手通过；没有模型任务，没有复制账号令牌，没有打开旧会话。可通过 `node tests/agent-cycle/host-local.mjs` 重现此独立探测，证据为 `.tmp/agent-cycle/host-local.json`。安装状态探测不作为公共套件的跳过测试。Antigravity 本机协议与模型执行未验证。模型订阅或收费调用均未执行。
- 最终 Windows 本地构建通过；现有单 Agent 的真实 Electron / native Review / 关闭重开 / companion context-proposal-status 与离线候选交接兼容流程通过（14 次本机合成响应，`.tmp/agent-cycle/electron-agent.json`）。Electron 44.3.0 win32/x64 的原生 SQLite 事务与重开、Kernel 重开、ASAR 程序副本、凭证加密和迁移验证通过。受影响界面覆盖中英文、浅色/深色/高对比、1100/1440 桌面宽度、长内容、键盘和 200% 文本；`.tmp/agent-cycle/electron-team-visual.json` 补充会话室筛选和未知能力本地化检查。
- Skill 生成与安装回归共 17 项通过；最终 companion 中的 Skill 和候选助手与源码 SHA-256 一致。构建未引入完整 Pi harness 或改变已冻结的依赖闭包。
- **`pnpm verify:public` 完整通过**：public-unit 376、agent-cycle 65、foundation 396，共 **837 项实际执行、0 失败、0 跳过**；生产 lint、类型、schema、契约、架构、文档链接、仓库形状与历史安全检查通过。最终报告为 `.tmp/agent-cycle/public-s05-s06/shared-public.json`，完整日志为 `.tmp/agent-cycle/public-s05-s06-verified.log`。检查在提交前的最终工作树执行，报告的 sourceCommit 为接续基点 a130491；随后提交相同实现。历史扫描覆盖该基点的 211 个提交，不冒称已扫描后续新提交。
- 最小反例先暴露、再修复了旧进程夹具的工具集假设、同目标恢复后旧消息 epoch 判断、跨 worker 尝试归属、相同 Host 会话更换产品和外部候选 Review 产生者标记；最终公共回归包含相应修复。公共总入口最初拒绝可跳过的安装探测，已改为独立无模型脚本；没有修改总入口的完整执行断言。
- S03/S04 历史820项公共检查及历史 Windows/Electron 结果仅作接续证据，本轮没有在开工时重复全套执行。最终结果以本节和本轮临时报告为准。

验收范围：**S06 的内嵌 Pi 四模式、合成模型下的生产协作闭环、实际 Electron 和 Windows 本地构建通过本轮本地研发验收；S05 的交接入口、能力注册、专用协议转换与已安装 Codex/Pi 无模型握手已验证，控制级接入没有完成。**

未通过验收：缺少外部 CLI 受管模型生命周期的生产调度闭环，以及真实外部模型调用验证。前者属于尚未开放的执行路径，不能只解释为缺少付费授权；后者因本轮未授权订阅/收费调用而保留。Antigravity 另缺明确本机安装入口与安装版本协议验证。该限制不影响已经实际运行的内嵌 Pi 多 Agent 与各 Host 的手动候选交接。研发范围停止在 S07/S08 入口之前，不启动后续科研工作流、长期记忆或机会池；不能将本节读作 S05/S06 全范围无缺口完成。

## 当前完成：S03/S04；下一入口：S05/W12–W14（2026-09-25）

本次用户授权在 S01/S02 成果上连续实施 W08 → W09 → W10 → W11，覆盖旧文档的“S03 未授权”和“每阶段停止”。唯一工作树仍为本仓库；从 `7460bc8d1f81aef3a2d76aa4ab416a7c7b2b1151` 新建 `codex/agent-cycle-s03-s04`，未回退成果。原 `progressive-brief.test.ts` 无内容差异的状态标记和未跟踪资料保持原状。本节是当前事实，下文 S01/S02 记录为历史证据。

验收结论：**S03/W08–W09、S04/W10–W11 均通过本轮本地研发验收**。可运行功能、故障恢复、真实 Electron 界面、Windows 开发构建和最终 companion 交接已验证；`pnpm verify:public` 完整通过。实现保存在 `codex/agent-cycle-s03-s04` 的本地提交中；验证针对该提交的实现内容，历史安全检查检查提交前的209个既有提交。准确停止点为 **S05/W12–W14**，未实施真实外部 Host 专用适配、多 Agent 或机会池。

### 2026-09-26 接续核验

本次接手时，实际 HEAD 已为 `d0d14403372ba87513d3c27d2e062791c332e297`（`Implement managed single-agent runs and durable task handoff`），分支已为 `codex/agent-cycle-s03-s04`。核对提交差异、生产 Pi/broker/运行服务、迁移、上游所选源码、最终 companion 与既有验收证据后，沿用已完成的实现，没有回退到 S01/S02，也没有重复实施或进入 S05。原测试状态标记及未跟踪资料保持不变。

- 当前 HEAD 重新运行 Agent 周期回归：15 文件、48 项全部通过，包含独立进程争用、进程终止点恢复、未知外部执行不重发、Pi/FakeRuntime、权限和交接边界；报告为 `.tmp/agent-cycle/takeover-agent-cycle.json`。
- 同一现有 Windows 构建重新运行 `node tests/agent-cycle/electron-agent.mjs`，完整流程通过：真实可信窗口、带 locator 的证据不足候选、用户 Review、转向/暂停/重开、最终 companion 交接及中英文/主题/键盘/200% 文本。14 次本机合成请求，错误记录为空，单次初始化观察约506ms。结果及实际窗口截图仍在 `.tmp/agent-cycle/electron-agent.json` 和 `agent-*.png`。首次在受限执行环境中发生 GPU 子进程退出与页面加载失败，尚未进入产品流程；正常本机会话复跑通过，未改变应用安全设置。首次失败记录保存在 `takeover-electron-restricted.json`。
- 最终 companion 的 Skill 与候选助手分别同当前仓库源文件 SHA-256 一致。既有 `pnpm verify:public` 的820项公共回归、Windows 构建及原生运行验证继续复用；本次没有重跑这些总入口，不把历史记录写成本次执行。产品代码、依赖及构建未作修改，本次仅补充本接续记录。

接续核验通过，准确下一入口仍为 **S05/W12–W14**；真实外部 Host、收费模型及任意代码隔离的未验证边界保持不变。

### 产品与接口

- **W08 / S03**：Research Room 新增“研究任务”。用户选择材料版本、输入目标、查看工具参数限制、接收方、完整 Grant、资源与有效期；真正的原生可信窗口取消不生成许可，批准才可执行。`strict_request` 继续原 assessment Manifest 语义；新工具协议明确为 `delegated_task`。TaskGrant 绑定项目/运行/目标/权限版本、材料版本与片段/外发范围、固定工具参数限制、完整 Provider/凭证非秘密绑定、受管候选句柄、总资源和期限。模型文字、候选包、Host 消息没有授权效力。
- **W09 / S03**：生产 `PiRuntimeAdapter` 驱动真正 Pi 循环，经 ToolBroker 实际读取来源页、确定性统计、保存候选、提交核查意见。无任意 fs/shell/fetch/数据库工具。工具 hook 后重核最终参数、真实资源和执行票据；请求序列化后经 RequestBroker 与 S01 配置锁再次核验，所有轮次使用同一注入传输；没有内置重试、fallback、全局扫描、遥测或默认工具。半截参数不执行，重复调用不重复副作用；页读取返回 SourceRef 和继续读取位置。隐藏 thinking/reasoning 不进入持久记录。
- 任务转向由真实用户操作产生方向回执；范围子集派生 Grant，继承根预算与期限，扩大权限/预算/期限须重新批准。转向清空旧上下文并隔离旧票据；已证明未派发的预留释放，已派发未知消费保留。AbortSignal 传播取消；迟到结果和 usage 保持原目标与执行归属，不推进新方向。任务目标变更不改变正式 Brief。
- **W10 / S04**：同一项目 SQLite 内保存 Run、Task、Grant、Attempt、公开事件、消息、候选索引、预算预留和 checkpoint。运行 writer 不能写正式研究对象。派发前持久意图，执行后记录观察/usage/结算；独立执行租约和 fencing 防止双进程派发。恢复区分未发送、已发送未知、已收到未 checkpoint、候选已发布未索引；不以整任务重跑替代。启动 App 不恢复联网，活动任务变为需用户处理的 paused/uncertain。运行已完成还须有 Markdown 候选与来源核查意见，模型 final 单独不能完成任务。
- 一份 Run 总预算跨暂停/方向/重启保持；并发固定1，默认请求12、工具60、每请求输出上限受配置约束、候选总字节2 MiB。工具页6000字符、候选正文2 MiB、来源128，完整限制随 Grant 绑定；保留 S02 解析限制。cumulative usage 按 session/window 去重，高水位增量合计示例为190；unknown 不冒充0，不显示伪精确价格。重复动作/结果/错误及 ABAB 信号由服务负责提醒和暂停，合法新页不算停滞。
- 运行读取投影按128条分页，正文通过单独候选读取；公开活动有中英文文案。用户可经原生保存选择器导出候选，候选 Python 脚本明确未运行。任意代码隔离能力为 unavailable，未退回裸 shell。
- **W11 / S04**：扩展既有 HostDraftBridge 的 `/context`、`/proposals`、`/status`，无第二条正式写通道。ContextBundle/ProposalEnvelope 1.0.0 绑定 project/run/epoch/goal/grant/session/source/digest/expiry，bridge 明确 draft-only，保留 loopback、Bearer、Origin、会话隔离。相同 ID 内容返回既有结果，异内容拒绝；拒绝跨项目/运行、未来schema、过期/旧令牌、路径穿越和会话串线。已保存候选但 ack 丢失可在显式同会话重连后查询执行事实，旧 envelope 不因此获得重放权限。
- 通用 Host 能力表逐项区分读、候选提交、启动、事件、转向、取消、恢复、usage、权限；只读/提交候选有合成协议证据，外部 Host 生命周期均 unsupported/unknown。流解析限制帧/队列/半行字节，正确拼接 UTF-8，隔离 stderr，拒绝缺 final 和错会话；没有 continue latest。FakeRuntime/FakeHost 只在测试目录。真实 ChatGPT desktop、Antigravity、独立本机 Pi 尚未探测。
- 打包 Skill 已改为 Brief、批准的材料/范围、候选、Review 及实际桥接流程；`scripts/candidate.mjs` 支持 context/propose/submit/status 和明确“尚未提交”的离线 Review 候选包。canonical 权威源、生成器、生成副本和安装清单同步包含助手脚本；旧安装的归属 hash 仍可识别，外来文件和路径逃逸仍拒绝。构建复用 `desktop-companion.mjs` 整目录携带 Skill，验证使用隔离目录，未改真实 Skills、AGENTS 或 MCP 配置。

### 存储与恢复边界

- 027 `027-agent-task-grants`：Run 头与 Grant；028 `028-agent-run-ledger`：同一体系的运行记录。首次使用任务功能经受管预备份依次迁移；026 不复用，未使用新功能的旧项目仍可保留25/26。SQLite authorizer、严格 parser、repository、UnitOfWork、投影、备份/恢复/遗忘一并扩展。
- 候选文件复用 S02 的受管不可变内容发布，先记录意图再发布并登记索引；恢复凭记录的 digest 与字节数对账。无法验证的外部请求保留 uncertain 与预算占用，不通过换 attemptId 自动重发，不承诺任意服务 exactly-once。
- 材料遗忘立即使相关 Run、上下文、摘要、候选和派生 Review 正文失效；终态 Review 正文通过已有隐私证明通道清除，正式回执与裁决不变。受管文件和备份进入现有显式隐私清理闭包；外部导出副本仍需用户管理。备份恢复拒绝覆盖已经变化的运行账本，不能倒退消费或复活撤销许可；账本一致时可恢复缺失候选文件。

### 参考源码与依赖

实际阅读并复用了 Pi agent/package/index/loop/types/streamFn 的所选闭包、MiniMax embedded-host/pi-turn-runner/runaway-guard，以及 ZCode permission-input-recheck/runtime-task registry/message-steering。没有安装三个上游工作区，也没有运行时相对导入未跟踪参考目录。

项目依赖固定 `@earendil-works/pi-agent-core` 0.87.0、`@earendil-works/pi-ai` 0.87.0、typebox 1.3.27。Pi public root 探针包含 harness/bash，隔离探针807136字节/629模块；因此按允许的源码复用路径保存 MIT 的真实 `agent-loop.ts` 和 `stream-fn.ts`，只改 TS 导入后缀及3个已有长度保护的非空断言，并保留来源与许可证。使用公开类型与注入端口；生产 emitted closure 只包含所需 Pi utils 与 typebox，不含 harness/provider SDK/遥测。构建对此失败关闭，并随产物保留 Pi 与 typebox 许可证。MiniMax 只借鉴组合/进展检测，ZCode 只借鉴最终参数重核及身份隔离；没有第二套循环/会话库/重试预算，也没用 MemoryStorage 承担恢复。

### 验证与运行

本轮证据写入 `.tmp/agent-cycle/`，不提交数据库、截图、日志或合成临时工作树。新增测试沿用 `tests/agent-cycle/vitest.config.ts` 的生产入口并由 `pnpm verify:public` 执行。

- 公共总入口本次完整通过：lint、类型、契约、仓库、架构和历史安全检查，以及47文件/376项公共单元、15文件/48项 Agent 周期、65文件/396项基础回归（合计820项）。48项包含既有 S01/S02 检查；未把历史通过记录冒充本次执行。失败回归先暴露最终目标改写、迟到 usage 归属、候选/索引中断、备份倒退和材料遗忘副本问题，再修复运行路径。另完成 CLI 受影响类型检查和交接文档链接检查。
- W08/W09 定向证据：拒绝/取消/撤销/过期/子集授权、最终参数重核、本地读取与外发分离、FakeRuntime 与真实 Pi 使用同一 broker、缺失传输失败、半截调用不执行、重复副作用抑制、转向旧票据失效、隐藏 reasoning 排除、公开事件背压。
- W10 定向证据：独立子进程竞争同一 Run；prepared/sent/received/published 进程终止点恢复；本机假服务已产生副作用后断开连接，重开保持 uncertain 且不重发；累计 usage 190、未知占用、迟到结算；合法分页与真正停滞；候选不可变文件/索引部分失败、备份与遗忘闭包。
- W11 定向证据：跨项目/运行、过期、未来 schema、恶意 Origin、路径穿越、消息异内容重放、丢 ack 和精确 hostSession 重连；UTF-8 拆包、帧/队列/半行限制、stderr、中途退出、缺 final。Skill 生成漂移失败后修复权威源与安装闭包，17项隔离生成/安装回归重跑通过，没有放宽原有文件保护断言。
- Windows 本地开发构建与 Electron 44.3.0 x64 运行检查通过：SQLite 事务与重开、Kernel 草稿重开、物理 ASAR 程序副本、原生凭证加密及旧凭证迁移均通过。最终 main 为2,437,050字节；Agent 相关 emitted inputs 合计486,261字节（包含所用 Pi utils/typebox，不是相对基线增量）。生产依赖闭包检查未发现 harness/provider SDK/遥测。单次合成启动观测561ms，仅作为本机观察，不作性能保证；事件 sink 测得最多1个在途回调，适配器释放和 Electron 退出均通过。未执行其他平台或 Release 验收。

证据入口：`public-gate.log`、`public-s03-s04/*.json`、`final-agent-cycle.json`、`skill-installation.log`、`electron-agent.json`、`agent-*.png`、`desktop-runtime-s03-s04.log`；路径均相对于上述临时目录。复核命令为 `pnpm verify:public`、`node tests/agent-cycle/electron-agent.mjs`、`node scripts/verify-desktop-runtime.mjs`。本轮沿用已有测试和真实窗口捕获设施，没有另建验收平台。

`node tests/agent-cycle/electron-agent.mjs` 已在真实构建中完成：空项目 → Source-A_v1 → 取消/批准任务 → Pi 逐段读到 fragment-4 的因果限制 → 带 locator 的“证据不足”意见与 Markdown → 用户 Review 保存关联性证据 → 重开查询来源/候选/回执。空项目没有 Brief 时不得保存需绑定 Brief 的决定，界面给出明确提示；不会自动创建 Brief。还验证了用户任务转向、暂停后的 unknown、取消撤销、手动继续、最终 companion Skill 的假 Host 候选往返，以及中英文/浅深高对比/1100与1440宽/键盘/200%文本。该工程闭环只使用本机合成服务和假凭证，不证明模型科研质量或真实 Host 支持。

正常启动仍为 `pnpm start`。开发构建为 `node scripts/build-desktop.mjs`；首次任务迁移前有本地备份。单次 assessment、手动材料、Brief、Review、历史及导出路径保留。下一入口明确为 **S05/W12–W14**：对实际 Host 独立探测及适配；内嵌 Pi 合成闭环不是三个 Host 的验收证明。本轮不包含付费调用、真实资料外发、全局安装、远端推送、Release 或长期后台运行。

---

## S01/S02 历史记录（2026-09-24，以下范围表述不限制本次 S03/S04）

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
