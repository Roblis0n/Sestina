# W27：Linux 加密凭证库与旧凭证迁移

状态：同一 Linux 环境此前实际 runtime 报告 credentialEncryptionAvailable=false、legacyCredentialMigration=false。这是明确限制；最终 AppImage 启动、测试夹具凭证拒绝、24 项 desktop tests 不把它升级为真实加密凭证库或迁移成功。

下一次在用户获准且确有可用系统 Secret Service/加密凭证后端的 Linux/x64 临时环境，先运行无真实密钥的能力探测，再以合成 secret 验证保存/读回/拒绝/删除和重开。真实账号凭证不进入日志、源码包、环境快照或候选；新持久访问/凭证保存按用户权限处理，不复制旧账户目录。

入口：packages/secrets/src/linux-secret-service.ts、apps/desktop/src/{session-secrets,credential-prompt,main}.ts。已有底线：node node_modules/vitest/vitest.mjs run --project desktop；node scripts/verify-desktop-runtime.mjs。须保留实测原生能力字段，不能只引用测试总数。

旧凭证迁移另做精确旧版本→新版本临时 profile 验证：接收方/凭证归属明确、可读回才发布可用配置、旧来源保留、取消不转换、删除不复活。若真实后端仍不可用，保留显式 session-only/不可用状态，不启用明文持久化或假称迁移完成。
