<div align="center">
  <img src="apps/research-room/client/public/sestina-logo.png" width="136" height="136" alt="Sestina logo">
  <h1>Sestina</h1>

[![Main CI](https://github.com/Roblis0n/Sestina/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Roblis0n/Sestina/actions/workflows/ci.yml?query=branch%3Amain)
[![License](https://img.shields.io/badge/license-Apache--2.0-2f6f62.svg)](LICENSE)

**English** · [简体中文](docs/i18n/README.zh-CN.md) · [日本語](docs/i18n/README.ja.md) · [Español](docs/i18n/README.es.md) · [Français](docs/i18n/README.fr.md) · [Deutsch](docs/i18n/README.de.md)
</div>

## [Download for Windows x64 · 下载 Windows x64 版](https://github.com/Roblis0n/Sestina/releases/download/v0.3.0-g10.b760eb2c/Sestina-0.3.0-g10.b760eb2c-win32-x64.exe)

**[RC10 · v0.3.0-g10.b760eb2c](https://github.com/Roblis0n/Sestina/releases/tag/v0.3.0-g10.b760eb2c)** · [Offline ZIP](https://github.com/Roblis0n/Sestina/releases/download/v0.3.0-g10.b760eb2c/Sestina-0.3.0-g10.b760eb2c-win32-x64-offline.zip) · [Checksums](https://github.com/Roblis0n/Sestina/releases/download/v0.3.0-g10.b760eb2c/SHA256SUMS-release.txt) · [安装与恢复 / Guide](https://github.com/Roblis0n/Sestina/releases/download/v0.3.0-g10.b760eb2c/Windows-Guide.md)

**Only Windows x64 is supported. Unsigned preview.** Live model calls have not been verified. This build predates the dependency fixes on main. Test with trusted project copies and keep a separate backup. The CI badge tracks main.

**仅支持 Windows x64。未签名预览版，未验证真实模型。** 此安装包早于主分支的依赖修复。请先备份，仅使用可信的项目副本试用。

Installer SHA-256 · 安装器校验值

```text
cbe672b3a2108c719fb10ffd0994417376d2c4ac01ef41196f14368b313cdfa0
```

---

Sestina is a local, interactive research application for work that lasts longer
than one chat. Its Research Room keeps the active question, evidence, decisions,
open issues, corrections, provenance, and next safe action in one continuous
workspace. Models can propose changes, and only the user can accept, reject, resolve, waive,
or change research direction.

![Sestina Research Room showing the active research line, review workspace, and context inspector](docs/assets/research-room-overview.png)

Research state lives in the selected project's `.sestina` directory. A local
review can proceed without a model. Context Manifests show the selected content
and exact outbound request for you to confirm before a model assessment. The public MCP interface is
read-only. See the [privacy contract](PRIVACY.md), [security policy](SECURITY.md)
and [data-flow inventory](docs/security/DATA-FLOW.md).

## Current source

The Electron Research Room is the default application. `pnpm start` opens the desktop,
`pnpm build` builds it, and `pnpm package win32` prepares a local installer.
Historical project content remains readable and can be explicitly brought into
Review. CLI `context` and `doctor` are read-only.

In Research Room, **Today / Review** shows pending work. **Project** opens
materials, research design, saved tasks, manuscripts and reproduction. Choose a
saved task to resume it, or use **New task** to select a workflow. Model
connections and backup tools are in **Settings**.

The project format is documented in the [product definition](docs/product/CURRENT-PRODUCT-DEFINITION.md).
For current platform support and installation details, see the
[implementation status](docs/agent-cycle/IMPLEMENTATION-STATUS.md) and [desktop guide](apps/desktop/README.md).

## Build from source

Use Git, Node.js 24.x and Corepack. For Windows x64, set
`SESTINA_PYTHON_BUILD_SOURCE` to the selected CPython 3.12.10 directory and
install the .NET build prerequisites described in the [desktop guide](apps/desktop/README.md).

```text
git clone https://github.com/Roblis0n/Sestina.git
cd Sestina
corepack enable
pnpm install --frozen-lockfile
pnpm start
```

Development starts with the [documentation index](docs/README.md), [architecture
overview](docs/ARCHITECTURE.md), and [accepted design](docs/product/restructure/README.md).

## Earlier previews

The [Windows desktop preview `v0.3.0-g10.6b5dd243`](https://github.com/Roblis0n/Sestina/releases/tag/v0.3.0-g10.6b5dd243)
is an unsigned prerelease with its own source and schema. The older
[`v0.2.0` preview](https://github.com/Roblis0n/Sestina/releases/tag/v0.2.0)
uses archives and Node.js 24. Installation guides are available for
[Windows](docs/release/INSTALL-WINDOWS.md), [macOS](docs/release/INSTALL-MACOS.md)
and [Ubuntu](docs/release/INSTALL-LINUX.md).

## Contributing

Issues and pull requests are welcome. Use synthetic data only—never attach real
research content, project databases, Provider responses, credentials, private
paths, or raw logs. See [CONTRIBUTING.md](CONTRIBUTING.md),
[SUPPORT.md](SUPPORT.md), and the [Code of Conduct](CODE_OF_CONDUCT.md).
The repository's shared checks for contributions run with `pnpm verify:public`.

## License and marks

Source code and project documentation are available under the
[Apache License 2.0](LICENSE). Required attribution is in [NOTICE](NOTICE), and
bundled dependency terms are recorded in
[third-party notices](docs/release/THIRD-PARTY-NOTICES.md). The copyright
license does not grant trademark rights in the Sestina name or official logo;
see [TRADEMARKS.md](TRADEMARKS.md).
