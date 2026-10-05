<div align="center">
  <img src="apps/research-room/client/public/sestina-logo.png" width="136" height="136" alt="Sestina logo">
  <h1>Sestina</h1>
  <p><strong>A local research room that keeps AI-assisted work aligned, inspectable, and under your authority.</strong></p>
  <p>让长期 AI 辅助研究保持聚焦、可核查，并始终由你裁决。</p>

[![Release](https://img.shields.io/github/v/release/Roblis0n/Sestina?display_name=tag&sort=semver)](https://github.com/Roblis0n/Sestina/releases/latest)
[![CI](https://github.com/Roblis0n/Sestina/actions/workflows/ci.yml/badge.svg)](https://github.com/Roblis0n/Sestina/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-2f6f62.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node.js-24.x-5f8f68.svg)](.node-version)
[![Local first](https://img.shields.io/badge/data-local--first-3f5f78.svg)](PRIVACY.md)

**English** · [简体中文](docs/i18n/README.zh-CN.md) · [日本語](docs/i18n/README.ja.md) · [Español](docs/i18n/README.es.md) · [Français](docs/i18n/README.fr.md) · [Deutsch](docs/i18n/README.de.md)
</div>

---

Sestina is a local, interactive research application for work that lasts longer
than one chat. Its Research Room keeps the active question, evidence, decisions,
open issues, corrections, provenance, and next safe action in one continuous
workspace. Models can propose; only the user can accept, reject, resolve, waive,
or change research direction.

![Sestina Research Room showing the active research line, review workspace, and context inspector](docs/assets/research-room-overview.png)

## Why Sestina

Long-running AI research often fails quietly: the question drifts, an old audit
is repeated, a suggestion becomes an apparent decision, evidence boundaries
disappear, or a polished answer hides an argumentative jump. Sestina turns
those failure modes into visible research objects and explicit actions.

| Research need                     | What Sestina provides                                                 |
| --------------------------------- | --------------------------------------------------------------------- |
| Keep the real question in view    | A persistent active research line and versioned Research Brief        |
| Separate proposals from decisions | A user-only Authority Gate and append-only receipts                   |
| Know what leaves the machine      | Exact, reviewable Context Manifests before Provider calls             |
| Challenge an AI assessment        | Correction appeals and an independently configured second opinion     |
| Compare genuine disagreement      | A bounded, mutually blind two-participant deliberation room           |
| Resume without inventing context  | Project-scoped governed memory, backups, restore, and schema recovery |

## The product boundary

```mermaid
flowchart LR
    U[User<br/>sole research authority] --> R[Research Room<br/>primary interface]
    R --> K[Research Deliberation Kernel<br/>state, rules, receipts]
    K --> L[(Local project<br/>.sestina)]
    H[CLI · read-only MCP · host adapters] --> K
    P[Optional model Provider] -. exact confirmed manifest .-> K
    K -. proposal or evidence only .-> U
```

- **Local-first:** project state lives in the selected project's `.sestina`
  directory. There is no Sestina cloud account, background sync, telemetry,
  crash upload, or automatic research-content logging.
- **Explicit outbound context:** optional Provider requests remain disabled until
  the user configures a connection, inspects the exact Context Manifest, and
  confirms that bound request.
- **Fail-closed authority:** Provider output, agreement, signatures, hashes, and
  tool success never mutate research authority.
- **Thin integrations:** CLI, Skills, MCP, and host adapters expose the Kernel;
  they do not duplicate its rules. The public MCP surface is read-only.

Read the [privacy contract](PRIVACY.md), [security policy](SECURITY.md), and
[data-flow inventory](docs/security/DATA-FLOW.md) before using real research
material.

## 2026-10-03 integrated local source (not a published release)

The 2026-10-01 source delivery is now integrated into the main repository with its original history and user work preserved. The sole current implementation/evidence and next-development entry is [agent-cycle status](docs/agent-cycle/IMPLEMENTATION-STATUS.md). The dated Linux instructions and evidence retain their original artifact scope. The historical Windows preview below remains a distinct released artifact.

Current source adds exact external Host selection through the existing Run/Grant/coordinator and source-linked candidate/Review path, plus probed Windows and Linux x64 single-process Python backends. Windows uses LPAC with read-only inputs, no network capability, and four bounded memory output slots through open/io.open/pathlib. Host protocol tests and synthetic ports do not establish live accounts, model quality, or desktop-product compatibility. Native external execution remains gated where its tool/configuration boundary cannot be verified; no embedded-Pi fallback is used. Fixed statistics, export-only, and isolated execution remain separate choices. Imported Notebook outputs are unverified; only explicitly selected visible Python cells may run under the isolated profile.

Kernel base schema25, feature migration ceiling33, package.json0.2.0 and candidate distribution0.3.0-g10.<source> have distinct meanings. The appended [033 format marker](docs/migrations/SCHEMA-033-HOST-EXECUTION-METADATA.md) protects Host execution metadata; migrations 026–032 retain their original bytes. Windows external Host execution and macOS code isolation remain unsupported. A definite refusal is saved as not_executed with its reason and candidate reproduction package; a dispatched operation whose result was lost remains unknown and cannot be rerun automatically. No production updater, signing or public release is enabled.

## Windows desktop preview and current source

The [Windows Desktop Preview `v0.3.0-g10.6b5dd243`](https://github.com/Roblis0n/Sestina/releases/tag/v0.3.0-g10.6b5dd243)
is available now. [Download the Windows x64 installer](https://github.com/Roblis0n/Sestina/releases/download/v0.3.0-g10.6b5dd243/Sestina-0.3.0-g10.6b5dd243-win32-x64.exe)
and run it; the app includes Node and requires no terminal to start. The installer
is unsigned and has no configured production update source. macOS/Linux desktop
downloads and complete native acceptance are deferred for this preview.

The current source defaults to the schema-25 Electron Research Room. `pnpm start`
opens the desktop app; `pnpm build` builds it and `pnpm package win32` creates a
local installer. Today / Review, Project, Search and Settings share one Kernel.
Old Room/Pilot execution and generic legacy writes have exited the normal public
API and desktop build. Existing history remains readable, exportable and explicitly
convertible to Draft through the Kernel. CLI `context` and `doctor` are read-only.

The published Windows package uses schema 25 and exact source `6b5dd243`; later
verification and documentation commits on `main` do not change those released
bytes. The `v0.2.0` schema-20 archives remain available. The older capability
examples and archive installation instructions below describe that historical
release; use the [desktop instructions](apps/desktop/README.md),
[publication status](docs/product/restructure/IMPLEMENTATION-STATUS.md) and
[current evidence](docs/product/restructure/G1-G3-EVIDENCE.md) for the desktop.

The current distribution recipe uses the Sestina product identity and preserves
existing settings and credential storage. The **0.3.0** Windows preview retains
its source suffix; full three-platform formal release remains separate. Explicit native
signing, notarization and production-update inputs are documented in the
[desktop distribution guide](docs/release/README.md#current-desktop-distribution-preparation).
The same workflow prepares Windows x64, macOS arm64 and Linux x64 artifacts;
workflow implementation does not establish that those platforms passed.

## Accepted product target after 0.2.0

The complete post-0.2 restructure is now an accepted product target. It
converges Review, user Authority, canonical state changes, exact outbound
Manifests, persistence, recovery, task-first navigation, and the desktop
lifecycle into one Kernel-owned path. The target distribution is an Electron
desktop application; the current `v0.2.0` archive remains a local loopback
research server preview.

This is design authority, not a shipped-feature claim. Read the
[acceptance and authority record](docs/product/restructure/README.md) and its
exact 18-file plan set before post-0.2 implementation work. The existing
installation and limitation statements below remain accurate for `v0.2.0`.

## Install the 0.2.0 public preview

The supported distribution is an archive, not a native installer. It requires
**Node.js 24.x** and a local browser.

1. Open the [`v0.2.0` release](https://github.com/Roblis0n/Sestina/releases/tag/v0.2.0).
2. Download `SHA256SUMS` and the one archive matching your system:
   - `sestina-research-room-0.2.0-windows-x64.zip`
   - `sestina-research-room-0.2.0-macos-arm64.tar.gz`
   - `sestina-research-room-0.2.0-ubuntu-x64.tar.gz`
3. Verify the archive SHA-256, then extract it into a new empty directory.
4. In the extracted Sestina directory, run:

```text
node start.mjs --version --json
node start.mjs
```

Open only the printed `http://127.0.0.1:...` address. Platform-specific details
are in the [Windows](docs/release/INSTALL-WINDOWS.md),
[macOS](docs/release/INSTALL-MACOS.md), and
[Ubuntu](docs/release/INSTALL-LINUX.md) guides.

> **Preview limits:** 0.2.0 has no installer, updater, code signing,
> notarization, background service, npm publication, or public write-capable
> MCP. Release verification proves software behavior and artifact integrity; it
> does not prove Provider semantic quality, research correctness, adoption, or
> market value.

## Build from source

Prerequisites: Git, Node.js 24.x, and Corepack.

```text
git clone https://github.com/Roblis0n/Sestina.git
cd Sestina
corepack enable
pnpm install --frozen-lockfile
pnpm verify:public
pnpm start
```

The desktop opens a local project explicitly. A Provider is optional: a saved
Draft can continue to a user-confirmed canonical decision entirely locally.
The old HTTP server is a historical development adapter, outside the desktop
package; its old research writing routes now reject calls.

## Repository map

| Path                  | Purpose                                                       |
| --------------------- | ------------------------------------------------------------- |
| `apps/desktop`        | Default Electron application and native lifecycle             |
| `apps/research-room`  | React Research Room and historical loopback adapter            |
| `packages/research`   | Research objects and user-authority domain model              |
| `packages/core`       | Research Deliberation Kernel and historical readers           |
| `packages/review`     | Deterministic and optional semantic review contracts          |
| `packages/storage`    | SQLite persistence, migrations, backup, and restore           |
| `integrations/mcp`    | Bounded read-only Model Context Protocol adapter              |
| `integrations/skills` | Generated host skill integration                              |
| `researchbench`       | Synthetic, reproducible development evaluation assets         |
| `docs`                | Product, architecture, security, release, and recovery guides |

The accepted post-0.2 product and implementation design is indexed under
[`docs/product/restructure`](docs/product/restructure/README.md).

Start with the [public documentation index](docs/README.md), the
[product definition](docs/product/CURRENT-PRODUCT-DEFINITION.md), or the
[architecture overview](docs/ARCHITECTURE.md).

## Contributing

Issues and pull requests are welcome. Use synthetic data only—never attach real
research content, project databases, Provider responses, credentials, private
paths, or raw logs. See [CONTRIBUTING.md](CONTRIBUTING.md),
[SUPPORT.md](SUPPORT.md), and the [Code of Conduct](CODE_OF_CONDUCT.md).

## License and marks

Source code and project documentation are available under the
[Apache License 2.0](LICENSE). Required attribution is in [NOTICE](NOTICE), and
bundled dependency terms are recorded in
[third-party notices](docs/release/THIRD-PARTY-NOTICES.md). The copyright
license does not grant trademark rights in the Sestina name or official logo;
see [TRADEMARKS.md](TRADEMARKS.md).

## Internal desktop candidate

The G10 Electron candidate is available from this source checkout. It uses the schema-25 four-entry research interface and is separate from the published v0.2.0 preview. See [desktop build and operation](apps/desktop/README.md) and the [current verification status](docs/agent-cycle/IMPLEMENTATION-STATUS.md). The local Linux continuation extends supported project migration to32 while retaining Kernel base25. It is not available as a new public Release. Three-platform installation and production signing acceptance are not complete.

The start page includes managed backup/recovery and explicit earlier-settings migration. Settings provides application appearance, OS-encrypted or explicit session-only credentials, installation-specific read-only MCP/Skills configuration, and manual update controls. No trusted update source is configured; checking reports that limitation without sending research data.
