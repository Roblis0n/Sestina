# W27：Windows/macOS 原生桌面验收

状态：本次 Linux/x64 不替代 Windows/x64 或 macOS/arm64 的真实安装、权限、锁/rename/fsync、凭证库和进程树证据。旧 Windows 发布/945 项只是历史。

分别在获准匹配 OS/架构环境从最终源码/锁与明确工具链构建实际安装器，记录 sourceCommit、dirty/字节清单、manifest、SHA、安装位置和临时 profile。走真实空项目→材料→Run→候选→Review→用户 Receipt→退出重开的路径，并复验配置迁移、凭证拒绝、项目锁、取消、未知不重发与必要视觉/可访问性状态。

已有入口：node scripts/run-desktop-platform.mjs --profile candidate --output .tmp/desktop-platform；node scripts/verify-desktop-artifact.mjs <实际展开目录> <实际manifest路径>。脚本选本机 platform/arch，不允许在 Linux 冒充另一个目标。

pnpm verify:platform 的旧 loopback writer 路径已实际 410 失败；保留原件，不能复活退役 writer 或以通过旧档案构建代替 Electron 安装。当前门必须消费真实匹配的安装器和验证结果。

签名/notarization/生产更新信任另行验证；无已验信任配置则 unavailable，不承诺自动更新或公开发布。
