# 2026-09-30 Linux continuation decisions

Authority: user message Sentinel_e0b58d9130708191bea2b5d773bfbe3e. Scope W12/W13/W14/W20/W24/W25/W26/W27 only plus required closure. Baseline commit 950e1321a0f2e79d32235a1f5743fbfabe1240b2; branch codex/dot-sestina-linux-20260930. Original ZIPs and extracted baseline are read-only. Prior Windows reports remain historical.

- D-L01: Add optional versioned external Host identity to the existing AgentScope. Absent on old grants means no external execution. Product/version/executable/configuration digest, supervised mode and host-owned retention are immutable within a derived grant. No secret/config/account copying. Execution selection is resolved in the existing application coordinator; no second database or scheduler.
- D-L02: Add isolated_python to the existing analysis workflow, with optional exact user-selected Python/Notebook source and SHA256. Fixed statistics/export-only stay distinct. The OS backend must pass positive and adversarial probes or fail closed; no bare-Python fallback. Input/code/backend/limits/output belong to the existing Analysis Job/attempt/candidate chain.
- D-L03: Preserve defaults and old schema semantics. Add a migration gate only for genuinely extended persisted execution contracts; base Kernel schema and maximum supported feature schema are separate. Restore/authorizer/privacy closure must include it.
- D-L04: Scope records, protocol synthetic tests, actual local process probes, model execution and human value evidence are separate. Current task does not authorize paid models, token access, global changes or public publication.
- D-L05: Initial Git status reports inherited CRLF differences across snapshot files while normalized git diff is empty. Preserve exact input bytes, including progressive-brief.test.ts. No full-tree normalization or cleanup.

- F-L01 baseline public unit actual failure: production-entry language POST503 because inherited test used real default configuration directory. Fix only the test's spawned process HOME/XDG/LOCALAPPDATA to an owned temporary directory; do not relax production permission checks. Original375pass/1fail retained.
- T-L01 test authoring correction: initial new analysis-contract fixture used two-part sourceKey; actual public contract requires artifact:revision:fragment. Correct the fixture and retain failed run.
- D-L06 append migration032 for host selection and isolated execution persisted contracts. No table added; migrations026–031 remain byte-identical. Schema25 base and existing continuity table threshold31 remain unchanged.

- F-L02 actual isolated Job computed successfully but publication rejected invalid_record: filesFor leaked backend-only digest/bytes into strict save_candidate arguments. Strip to name/text at application boundary; retain digest in manifest. Do not weaken ToolBroker. Original8pass/1fail and stack retained; regression covers real Job closure.

- D-L07 release identity keeps historical base schema25 and candidate0.3.0-g10.<actualcommit> strategy; adds explicit maximumProjectSchema32 and migration source digest. Package architecture is explicit/default actual native arch, not hardcoded Linux x64. This does not assert other target acceptance.
- T-L02 new public application routing fixture originally sent confirmed:false on actions that reject that unknown field. Correct fixture to include confirmed only on approval; five exact Host routes now pass synthetic-port end-to-end without a Provider.

- F-REV-01 independent actual Linux repro: custom exit0 with no output falsely completed a promised statistics artifact. Custom execution now explicitly binds expectedArtifacts to one or more fixed safe output slots; application and Kernel require their actual manifest presence before completion. Exit code remains0, job becomes failed/expected_output_missing; no invented statistics.

- F-L05 public foundation caught a new open/close race from awaiting an empty quiesce before fencing. Preserve synchronous no-runtime open initiation; runtime transitions capture and recheck session epoch around awaited cleanup, releasing opening guard on failure. Original foundation failure retained and original late-handle assertion unchanged.

- F-L03: installed Playwright prepends --no-sandbox on Linux unless chromiumSandbox:true. Existing native verification launch sites now explicitly retain Chromium sandbox; direct native smoke proved renderer sandbox enabled. Historical screenshots are not upgraded to this evidence.
- F-L04: pinned electron-builder26.15.3 also silently disables AppImage sandbox. A tracked pnpm patch changes only that default and fallback to fail-closed; real lock patch hash generated, all606 dependency package identities unchanged. No vendor version substitution or system security change.
- D-L08: external supervised Host budget controls Sestina prompts/attempt reservations, context/candidate bytes and local cancellation/deadline. Host-internal model calls, tokens/cost and retries are unknown, not a claimed remote hard cap. Internal network/retention is disclosed in trusted approval.

- F-L06 final public run reproduced two-process startup failure before the intended CAS barrier: both current-schema opens temporarily acquired the migration inspection lease, one exited storage_busy. Add a bounded1-second acquisition-only wait before any migration effect. Persistent writers still fail busy; no lease bypass, request replay or weakened exactly-one-commit assertion. Repeated original process-race regression is retained.
- F-L07 actual installed companion rejected schema32 as future because readonly context was hardcoded25. Restore supported-range validation without adding write capability; Checkpointed projects use immutable reads without new sidecars. Existing live WAL requires safe existing WAL/SHM, stable database/WAL hashes and file identities; only SQLite SHM operational reader metadata may change. Missing SHM, future schema or a racing write fails closed; committed live context remains readable.

- 最终接线：只读 MCP 的完整 50 条既有用例及 MCP/CLI 类型检查纳入公共门；Host 按钮改为“探测可用协议”，避免把无模型版本发现称为已连接。测试选择器同步，真实连接状态仍由回执决定。

- F-L08：真实 Electron 第二个 CSV 分析送审与先前 JSON 分析发生 idempotency_conflict。根因是跨 Run 的 Host invocation 仅哈希局部 rowIds/part。新调用增加 runId/candidateId 命名空间；保留旧 per-candidate reviewSelections 键和已链接 Review，旧导入未链接状态仅在精确连接与完整 envelope hash 匹配时对账复用。无正式采纳、无新 schema；公开 API RED 保留于独立审计 workflow-review-identity/red.log。

- F-L09：实际 AppImage 预打包在 CI 中出现上游“implicit publishing”警告。既有 config.publish=null 已使上游返回空发布配置，没有建立发布目标；显式补充 buildOptions.publish="never"，阻止 CI/tag 推断发布模式。保留原始日志、上游实现证据和会抓到选项缺失/发布配置变化的静态反例；不声称曾发生公开上传。

- F-L10：final-public-006的1104条Vitest与14条node评价测试均通过，但完整命令在文档门因上游许可原文相对README.ijg链接失败。仅将汇编通知中的该交叉引用展开为同一固定上游commit URL，明确编辑说明与原始许可hash含义，不改许可条款；重新执行文档门及最终构建。旧失败不改为通过。

- F-L11：独立源码ZIP新目录冻结锁安装在pnpm11因@google/genai2.21.0/protobufjs7.6.6未分类生命周期脚本而失败，并向隔离副本写入待审批占位。审查实际发布脚本后，在项目allowBuilds明确两者为false；不执行、不自动批准，不改606个依赖身份或锁字节。独立副本正常安装/构建与32项针对性测试通过；9项依赖Git历史的制品用例明确不计入无Git源码ZIP通过数。

- D-L09：按实际AppImage --appimage-version及188392字节runtime stub hash核对补充AppImageKit effcebc/libappimage/SquashFUSE/XZ liblzma已知通知；7-Zip等构建工具不冒称运行载荷。已知MIT/BSD/公有领域来源完整列出，未声称上游缺SBOM的全部原生依赖闭包已获法律认证。

- F-L12：真实Linux包日志指出默认Electron启动图标，而应用已有1024×1024 Sestina标识。仅为既有linux打包配置显式指定该原有PNG，与Windows/窗口标识来源保持一致；不新建或改绘品牌资源。最终外层制品另核查实际生成图标。

- D-L10：AppImage外层六个兼容库的ELF与官方工具tag及历史Ubuntu.deb逐字节匹配。保留完整版权/GPL/LGPL/X11通知并同处交付精确.dsc、上游源码与发行补丁；不将libindicator的GPL3误写为MIT/LGPL，不擅自重许可本项目，不删除依赖回避义务。组合许可、替换/重链接、完整原生SBOM仍有独立验收缺口，禁止据本候选声称可无条件公开再分发。
