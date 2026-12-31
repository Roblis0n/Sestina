<div align="center">
  <img src="../../apps/research-room/client/public/sestina-logo.png" width="120" height="120" alt="Sestina Logo">
  <h1>Sestina</h1>

[English](../../README.md) · **简体中文** · [日本語](README.ja.md) · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md)
</div>

## [下载 Sestina Windows x64 版](https://github.com/Roblis0n/Sestina/releases/download/v0.3.0/Sestina-0.3.0-win32-x64.exe)

[v0.3.0](https://github.com/Roblis0n/Sestina/releases/tag/v0.3.0) · [Offline ZIP / 离线包](https://github.com/Roblis0n/Sestina/releases/download/v0.3.0/Sestina-0.3.0-win32-x64-offline.zip) · [SHA-256](https://github.com/Roblis0n/Sestina/releases/download/v0.3.0/SHA256SUMS-release.txt) · [Guide / 安装与恢复](https://github.com/Roblis0n/Sestina/releases/download/v0.3.0/Windows-Guide.md)

[![Main CI](https://github.com/Roblis0n/Sestina/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Roblis0n/Sestina/actions/workflows/ci.yml?query=branch%3Amain)

仅支持 Windows x64，安装包未签名，需手动更新，真实模型调用尚未验证。请确认 [Latest](https://github.com/Roblis0n/Sestina/releases/latest) 为 v0.3.0，核对安装器 SHA-256，升级前保留完整项目副本。上方 CI 状态对应主分支。

[历史预览版 RC10](https://github.com/Roblis0n/Sestina/releases/tag/v0.3.0-g10.b760eb2c) 早于本轮依赖修复。

Sestina 是一个本地科研应用。研究室把研究问题、材料、决定、尚待解决的问题和修改记录放在同一项目里。模型可以提出建议，研究者决定是否采纳。

项目保存在所选目录的 `.sestina` 中。本地审议可以离线完成。请求模型评估时，由你选择材料、查看实际将发送的内容并确认。公开 MCP 提供只读访问。[隐私说明](../../PRIVACY.md) · [安全策略](../../SECURITY.md)

## 使用研究室

打开项目后，“今日／审议”列出待处理事项。在“项目”中可以查看材料、研究设计、研究任务、稿件和复现记录。打开已保存的任务即可继续工作，点“新建任务”才需要选择工作类型。模型连接与备份恢复在“设置”里。

当前源码默认启动 Electron 桌面版。`pnpm start` 启动应用，`pnpm build` 构建桌面版。旧项目的研究记录仍可读取，也可以由用户选入审议。CLI 的 `context` 和 `doctor` 提供只读查询。[当前产品与格式](../product/CURRENT-PRODUCT-DEFINITION.md) · [源码状态与平台支持](../agent-cycle/IMPLEMENTATION-STATUS.md)

## 从源码启动

准备 Git、Node.js 24.x 和 Corepack。Windows x64 构建还需设置 `SESTINA_PYTHON_BUILD_SOURCE`，指向所选的 CPython 3.12.10 目录，并安装桌面指南列出的 .NET 构建依赖。[桌面指南](../../apps/desktop/README.md)

```text
git clone https://github.com/Roblis0n/Sestina.git
cd Sestina
corepack enable
pnpm install --frozen-lockfile
pnpm start
```

开发入口见[文档索引](../README.md)、[架构说明](../ARCHITECTURE.md)和[已采纳的产品设计](../product/restructure/README.md)。

## 已发布的预览版

[Windows 桌面预览版 v0.3.0-g10.6b5dd243](https://github.com/Roblis0n/Sestina/releases/tag/v0.3.0-g10.6b5dd243) 提供未签名的 x64 安装包。更早的 [v0.2.0](https://github.com/Roblis0n/Sestina/releases/tag/v0.2.0) 使用压缩包，需要 Node.js 24.x。各版本的安装步骤见 [Windows](../release/INSTALL-WINDOWS.md)、[macOS](../release/INSTALL-MACOS.md) 和 [Ubuntu](../release/INSTALL-LINUX.md) 指南。

源码和文档采用 Apache License 2.0。提交问题或改动时请使用合成数据。[许可证](../../LICENSE) · [归属声明](../../NOTICE) · [商标说明](../../TRADEMARKS.md) · [贡献指南](../../CONTRIBUTING.md)
