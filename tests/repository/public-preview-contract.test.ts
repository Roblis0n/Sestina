import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");

function json(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(root, path), "utf8")) as Record<
    string,
    unknown
  >;
}

describe("public preview repository contract", () => {
  it("publishes the project under Apache-2.0 without enabling npm publication", () => {
    const license = readFileSync(resolve(root, "LICENSE"), "utf8");
    expect(license).toContain("Apache License");
    expect(license).toContain("Version 2.0, January 2004");

    for (const path of [
      "apps/research-room/package.json",
      "apps/cli/package.json",
    ]) {
      const manifest = json(path);
      expect(manifest.license).toBe("Apache-2.0");
      expect(manifest.private).toBe(true);
      expect(manifest.version).toBe("0.2.0");
    }
  });

  it("ships a privacy-safe public support surface", () => {
    for (const path of [
      "SECURITY.md",
      "SUPPORT.md",
      ".github/ISSUE_TEMPLATE/bug-report.yml",
      "docs/release/RELEASE-NOTES-0.2.0.md",
    ]) {
      expect(readFileSync(resolve(root, path), "utf8").length).toBeGreaterThan(
        100,
      );
    }
    const template = readFileSync(
      resolve(root, ".github/ISSUE_TEMPLATE/bug-report.yml"),
      "utf8",
    );
    for (const warning of [
      "research content",
      "secret",
      "project path",
      "raw logs",
    ]) {
      expect(template.toLowerCase()).toContain(warning);
    }
  });

  it("pins native desktop CI while retaining deterministic historical release assembly", () => {
    expect(
      readFileSync(resolve(root, ".github/workflows/ci.yml"), "utf8"),
    ).toContain("uses: ./.github/workflows/release.yml");
    const workflow = readFileSync(
      resolve(root, ".github/workflows/release.yml"),
      "utf8",
    );
    for (const expected of [
      "windows-2025",
      "target: win32-x64",
      "SESTINA_PYTHON_BUILD_SOURCE=",
      "python-version: \"3.12.10\"",
      "node apps/desktop/node_modules/electron/install.js",
      "bash scripts/prepare-linux-ci.sh",
      "GlobalFonts.has('Noto Sans SC')",
      "macos-15",
      "target: darwin-arm64",
      "ubuntu-24.04",
      "target: linux-x64",
      "node scripts/run-desktop-workflow.mjs",
    ]) {
      expect(workflow).toContain(expected);
    }
    const prerequisites = readFileSync(resolve(root, "scripts/prepare-linux-ci.sh"), "utf8");
    for (const required of ["bubblewrap", "util-linux", "fonts-noto-cjk", "unshare --user --map-root-user --net", "--size", "sha256sum --check"]) {
      expect(prerequisites).toContain(required);
    }
    const ci = readFileSync(resolve(root, ".github/workflows/ci.yml"), "utf8");
    expect(ci).toContain("windows_only: true");
    expect(workflow).toContain("windows-summary:");
    expect(workflow).toContain("needs: [shared, windows]");
    expect(workflow).toContain("run: node scripts/windows-ci.mjs verify");
    expect(workflow).toContain("run: node scripts/windows-ci.mjs baseline");
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).not.toContain("pnpm verify:platform");
    expect(workflow.match(/run: pnpm verify:public/g)).toHaveLength(1);
    for (const path of [
      "scripts/assemble-public-release.mjs",
      "scripts/verify-public-release.mjs",
      "scripts/package-pilot-kit.mjs",
      "scripts/audit-public-history.mjs",
    ]) {
      expect(readFileSync(resolve(root, path), "utf8").length).toBeGreaterThan(
        300,
      );
    }

    const historyAudit = readFileSync(
      resolve(root, "scripts/audit-public-history.mjs"),
      "utf8",
    );
    expect(historyAudit).toContain(
      "public history must have exactly one root commit",
    );
    expect(historyAudit).toContain("@users.noreply.github.com");
    expect(historyAudit).toContain("requiredPublicFiles");
  });
});
