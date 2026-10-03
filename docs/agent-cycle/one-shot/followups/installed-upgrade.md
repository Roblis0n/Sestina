# W27：真实旧安装器升级与恢复

状态：代码迁移、合成杀进程、运行包重开与同版重复安装均不能单独证明真实旧版本安装器升级。具体已测范围见共同证据快照。

下一次先确定用户获准的旧安装器、精确发布来源/版本/签名/SHA 与目标 OS，再在临时环境安装旧版，构建含 paused/unknown Run、未保存草稿、来源、预算和旧 Grant 的合成项目及可验证备份。使用当前实际新安装器完成升级/失败回退/卸载后重装；观察零自动 Provider 外发，草稿/未知事实不丢、不重发、不把新 Provider 身份继承旧 Grant。

入口：scripts/verify-desktop-upgrade.mjs、scripts/check-installed-desktop.mjs、packages/core/src/{agent-migration,recovery}.ts。现有升级脚本含 Windows 特定路径，执行前按真实目标核对，不能宣称 Linux 一跑即完成 Windows。

定向底线：node node_modules/vitest/vitest.mjs run --config tests/agent-cycle/vitest.config.ts tests/agent-cycle/active-backup.test.ts tests/agent-cycle/recovery/agent-migration.test.ts tests/agent-cycle/agent-migration-retry.test.ts。这是迁移/恢复机制证据，不替代上面的安装器流程。

关闭条件：旧→新实际安装链、暂停/未知/草稿恢复、失败路径与不可退回遗忘记录均有独立原始报告和制品身份；无法取得旧安装器时明确 not_run。
