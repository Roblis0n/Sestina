/**
 * Negative-fixture tests for check-repository-shape.mjs and
 * check-no-placeholders.mjs.
 *
 * Each test creates a temporary fixture directory, populates it with a
 * minimal repo layout that SHOULD trigger a failure, runs the check
 * script via spawnSync, and asserts exit code 1 + specific error text.
 */
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

// ── Helpers ──

const SCRIPT_DIR = resolve(import.meta.dirname, "..", "..");
const SHAPE_SCRIPT = resolve(
  SCRIPT_DIR,
  "scripts",
  "check-repository-shape.mjs",
);
const PLACEHOLDER_SCRIPT = resolve(
  SCRIPT_DIR,
  "scripts",
  "check-no-placeholders.mjs",
);
const NODE = process.execPath;

/** Create a minimal fixture and run the shape check */
function runShapeCheck(fixtureName: string, setup: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), `sestina-fixture-${fixtureName}-`));
  try {
    // Create minimal workspace structure
    mkdirSync(join(root, "packages"), { recursive: true });
    mkdirSync(join(root, "apps"), { recursive: true });
    mkdirSync(join(root, "integrations"), { recursive: true });

    // Common root files needed for checks 1-3
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: "sestina", private: true, type: "module" }),
    );
    writeFileSync(
      join(root, "pnpm-workspace.yaml"),
      'packages:\n  - "packages/*"\n  - "apps/*"\n  - "integrations/*"\n',
    );
    writeFileSync(join(root, "tsconfig.base.json"), "{}");
    writeFileSync(join(root, "vitest.config.ts"), "export default {};\n");
    writeFileSync(join(root, "eslint.config.mjs"), "export default [];\n");
    writeFileSync(join(root, ".npmrc"), "");
    writeFileSync(join(root, ".node-version"), "24\n");

    // Run setup callback
    setup(root);

    // Run the script
    const result = spawnSync(NODE, [SHAPE_SCRIPT, "--root", root], {
      encoding: "utf-8",
      timeout: 15_000,
    });

    return {
      root,
      exitCode: result.status ?? (result.error ? 1 : 0),
      stderr: result.stderr || "",
      stdout: result.stdout || "",
    };
  } catch (e) {
    return { root, exitCode: 99, stderr: String(e), stdout: "" };
  } finally {
    // Cleanup
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      /* ok */
    }
  }
}

/** Create a minimal fixture and run the no-placeholders check */
function runPlaceholderCheck(
  fixtureName: string,
  setup: (root: string) => void,
) {
  const root = mkdtempSync(join(tmpdir(), `sestina-ph-${fixtureName}-`));
  try {
    mkdirSync(join(root, "packages"), { recursive: true });
    mkdirSync(join(root, "apps"), { recursive: true });
    mkdirSync(join(root, "integrations"), { recursive: true });

    setup(root);

    const result = spawnSync(NODE, [PLACEHOLDER_SCRIPT, "--root", root], {
      encoding: "utf-8",
      timeout: 15_000,
    });

    return {
      root,
      exitCode: result.status ?? (result.error ? 1 : 0),
      stderr: result.stderr || "",
    };
  } catch (e) {
    return { root, exitCode: 99, stderr: String(e) };
  } finally {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      /* ok */
    }
  }
}

/** Helper: create a valid package with exports */
function createValidPackage(
  root: string,
  pkgDir: string,
  pkgName: string,
  indexContent: string,
) {
  const dir = join(root, pkgDir);
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: pkgName,
      type: "module",
      exports: { ".": "./src/index.ts", "./package.json": "./package.json" },
    }),
  );
  writeFileSync(join(dir, "src", "index.ts"), indexContent);
}

// ═══════════════════════════════════════════════════════════════════════════
// Positive fixture tests — legal imports must pass (exit 0)
// ═══════════════════════════════════════════════════════════════════════════

describe("check-repository-shape positive fixtures", () => {
  it("permits the CLI research-integrity subpath only when its package publicly exports the target", () => {
    const check = (specifier: string, expose: boolean) => runShapeCheck("skills-subpath", root => {
      createValidPackage(root, "packages/foo", "@sestina/foo", "export const value = 1;\n");
      createValidPackage(root, "apps/cli", "@sestina/cli", `export { value } from "${specifier}";\n`);
      createValidPackage(root, "integrations/skills", "@sestina/skills", "export const value = 1;\n");
      const exports = { ".": "./src/index.ts", ...(expose ? { "./research-integrity": "./src/research-integrity.ts" } : {}) };
      writeFileSync(join(root, "integrations/skills/package.json"), JSON.stringify({ name: "@sestina/skills", type: "module", exports }));
      writeFileSync(join(root, "integrations/skills/src/research-integrity.ts"), "export const value = 1;\n");
    });
    const allowed = check("@sestina/skills/research-integrity", true);
    expect(allowed.stderr).not.toContain("[FAIL]");
    expect(allowed.exitCode).toBe(0);
    expect(check("@sestina/skills/research-integrity", false).stderr).toContain("cross-package imports must use the package name or an explicitly permitted public subpath");
    expect(check("@sestina/skills/private", true).stderr).toContain("cross-package imports must use the package name or an explicitly permitted public subpath");
  });

  it("distinguishes verified local binary evidence from damaged or tracked data and untracked source", () => {
    // A one-entry ZIP containing the text "example" in a file named "demo".
    const zip = Buffer.from("UEsDBBQAAAAAACyejl2fm+xuBwAAAAcAAAAEAAAAZGVtb2V4YW1wbGVQSwECFAAUAAAAAAAsno5dn5vsbgcAAAAHAAAABAAAAAAAAAAAAAAAgAEAAAAAZGVtb1BLBQYAAAAAAQABADIAAAApAAAAAAA=", "base64");
    const digest = createHash("sha256").update(zip).digest("hex");
    const asset = "temp/run/.sestina/materials/blobs/" + digest;
    const check = (mode: string) => runShapeCheck("local-binaries", root => {
      createValidPackage(root, "packages/foo", "@sestina/foo", "export const value = 1;\n");
      const git = (...args: string[]) => {
        expect(spawnSync("git", ["-C", root, ...args], { windowsHide: true }).status).toBe(0);
      };
      if (mode !== "no-git") git("init", "-q");
      writeFileSync(join(root, ".gitignore"), "/pilot-private/\n/pilot-dist/\n" + (mode === "not-ignored" ? "" : "temp/\n"));
      mkdirSync(join(root, "temp/run/.sestina/materials/blobs"), { recursive: true });
      const bytes = Buffer.from(zip);
      if (mode === "damaged") bytes[34] = 0;
      writeFileSync(join(root, asset), bytes);
      if (mode === "tracked") git("add", "-f", "--", asset);
      if (mode === "source") {
        mkdirSync(join(root, "packages/foo/src/temp"), { recursive: true });
        writeFileSync(join(root, "packages/foo/src/temp/bad.ts"), "bad\0");
        writeFileSync(join(root, "temp/bad.ts"), "bad\0");
        writeFileSync(join(root, "temp/unknown"), zip);
        writeFileSync(join(root, "temp/not-a-font.pfb"), "bad\0");
        writeFileSync(join(root, "temp/run/.sestina/state.sqlite-shm"), "bad\0");
        writeFileSync(join(root, "temp/other.log"), "bad\0");
        writeFileSync(join(root, "temp/other.tmp"), zip);
      }
    });
    const local = check("ignored");
    expect(local.stderr).toContain("Identified untracked local binary files: local ZIP container (1)");
    expect(local.exitCode, local.stderr).toBe(0);
    for (const mode of ["no-git", "not-ignored", "tracked", "damaged"]) {
      expect(check(mode).stderr).toContain(asset + " contains a NUL byte");
    }
    const source = check("source");
    for (const name of ["packages/foo/src/temp/bad.ts", "./temp/bad.ts", "temp/unknown", "temp/not-a-font.pfb",
      "temp/run/.sestina/state.sqlite-shm", "temp/other.log", "temp/other.tmp"]) {
      expect(source.stderr).toContain(name + " contains a NUL byte");
    }
  });

  it("keeps local reference snapshots outside the product scan, but checks tracked references and untracked product source", () => {
    const check = (trackedReference: boolean, badProduct: boolean) => runShapeCheck("local-reference", root => {
      createValidPackage(root,"packages/foo","@sestina/foo","export const value=1;\n");
      writeFileSync(join(root,".gitignore"),"/pilot-private/\n/pilot-dist/\n");
      mkdirSync(join(root,"ZCode-main"));
      writeFileSync(join(root,"ZCode-main","sample.ts"),"untrusted snapshot\0");
      expect(spawnSync("git",["init","-q",root],{windowsHide:true}).status).toBe(0);
      if(trackedReference) expect(spawnSync("git",["-C",root,"add","--","ZCode-main/sample.ts"],{windowsHide:true}).status).toBe(0);
      if(badProduct) writeFileSync(join(root,"packages/foo/src/bad.ts"),"bad product\0");
    });
    expect(check(false,false).exitCode).toBe(0);
    expect(check(true,false).stderr).toContain("ZCode-main/sample.ts contains a NUL byte");
    expect(check(false,true).stderr).toContain("packages/foo/src/bad.ts contains a NUL byte");
  });
  it.each(["whl","docx"])("accepts a binary %s archive while still rejecting NUL in product source", (extension) => {
    const check = (withInvalidSource: boolean) =>
      runShapeCheck("wheel-boundary", (root) => {
        createValidPackage(
          root,
          "packages/foo",
          "@sestina/foo",
          "export const value = 1;\n",
        );
        const references = join(root, "local-references");
        mkdirSync(references);
        // Wheels are ZIP containers; an empty ZIP end record is binary as well.
        const archive = Buffer.alloc(22);
        archive.writeUInt32LE(0x06054b50);
        writeFileSync(
          join(references, `synthetic-container.${extension}`),
          archive,
        );
        if (withInvalidSource)
          writeFileSync(
            join(root, "packages/foo/src/text.ts"),
            "export const bad = '\0';\n",
          );
      });
    expect(check(false).exitCode).toBe(0);
    const invalid = check(true);
    expect(invalid.exitCode).toBe(1);
    expect(invalid.stderr).toContain(
      "packages/foo/src/text.ts contains a NUL byte",
    );
  });

  it("P1. accepts extensionless package-local import (./helper → helper.ts)", () => {
    const r = runShapeCheck("pos-local", (root) => {
      const dir = join(root, "packages", "foo");
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({
          name: "@sestina/foo",
          exports: { ".": "./src/index.ts" },
        }),
      );
      writeFileSync(
        join(dir, "src", "helper.ts"),
        "export const helper = 1;\n",
      );
      writeFileSync(
        join(dir, "src", "index.ts"),
        'import { helper } from "./helper";\nexport { helper };\n',
      );
    });
    expect(r.exitCode).toBe(0);
  });

  it("P2. accepts relative import within same package (../shared/helper)", () => {
    const r = runShapeCheck("pos-shared", (root) => {
      const dir = join(root, "packages", "bar");
      mkdirSync(join(dir, "src", "sub"), { recursive: true });
      mkdirSync(join(dir, "src", "shared"), { recursive: true });
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({
          name: "@sestina/bar",
          exports: { ".": "./src/index.ts" },
        }),
      );
      writeFileSync(
        join(dir, "src", "index.ts"),
        'export { sub } from "./sub/module";\n',
      );
      writeFileSync(
        join(dir, "src", "sub", "module.ts"),
        'import { shared } from "../shared/helper";\nexport const sub = shared;\n',
      );
      writeFileSync(
        join(dir, "src", "shared", "helper.ts"),
        "export const shared = 1;\n",
      );
    });
    expect(r.exitCode).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Negative fixture tests — each creates a minimal repo with ONE violation
// ═══════════════════════════════════════════════════════════════════════════

describe("check-repository-shape negative fixtures", () => {
  // 1. index.ts with only "export" inside comments → MUST FAIL
  it("1. rejects index.ts with only comment-based 'export'", () => {
    const r = runShapeCheck("comment-export", (root) => {
      const dir = join(root, "packages", "foo");
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({
          name: "@sestina/foo",
          exports: { ".": "./src/index.ts" },
        }),
      );
      // "export" only appears in comments
      writeFileSync(
        join(dir, "src", "index.ts"),
        "// This module exports utilities\n// See export docs for details\nconst x = 1;\n",
      );
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/no real export/i);
  });

  // 2. package.json missing root exports field → MUST FAIL
  it("2. rejects package.json missing 'exports' field", () => {
    const r = runShapeCheck("no-exports", (root) => {
      const dir = join(root, "packages", "bar");
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({
          name: "@sestina/bar",
          // No exports field
        }),
      );
      writeFileSync(join(dir, "src", "index.ts"), "export const a = 1;\n");
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/missing.*["']exports["']/i);
  });

  // 3. Cross-package import with subpath: @sestina/foo/internal/x → MUST FAIL
  it("3. rejects bare import with subpath like @sestina/foo/internal/x", () => {
    const r = runShapeCheck("subpath-import", (root) => {
      createValidPackage(
        root,
        "packages/foo",
        "@sestina/foo",
        "export const FOO = 1;\n",
      );
      createValidPackage(
        root,
        "packages/bar",
        "@sestina/bar",
        'import { FOO } from "@sestina/foo/internal/thing";\nexport const BAR = FOO;\n',
      );
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(
      /cross-package.*subpath|imports.*"@sestina\/foo\/internal\//i,
    );
  });

  // 3b. Cross-package import with lib subpath: @sestina/foo/lib/x → MUST FAIL
  it("3b. rejects bare import with lib subpath like @sestina/foo/lib/x", () => {
    const r = runShapeCheck("lib-subpath", (root) => {
      createValidPackage(
        root,
        "packages/foo",
        "@sestina/foo",
        "export const FOO = 1;\n",
      );
      createValidPackage(
        root,
        "packages/baz",
        "@sestina/baz",
        'import { FOO } from "@sestina/foo/lib/helper";\nexport const BAZ = FOO;\n',
      );
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(
      /cross-package.*subpath|imports.*"@sestina\/foo\/lib\//i,
    );
  });

  // 4. Relative import escaping package root → MUST FAIL
  it("4. rejects relative import escaping package root", () => {
    const r = runShapeCheck("relative-escape", (root) => {
      createValidPackage(
        root,
        "packages/foo",
        "@sestina/foo",
        "export const FOO = 1;\n",
      );
      createValidPackage(
        root,
        "packages/bar",
        "@sestina/bar",
        'import { FOO } from "../../foo/src/index";\nexport const BAR = FOO;\n',
      );
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/relative import escapes/i);
  });

  // 5. apps/ deep-importing shared package internal path → MUST FAIL
  it("5. rejects apps/ deep-importing package internals via subpath", () => {
    const r = runShapeCheck("app-deep-import", (root) => {
      createValidPackage(
        root,
        "packages/core",
        "@sestina/core",
        "export const core = 1;\n",
      );
      const appDir = join(root, "apps", "desktop");
      mkdirSync(join(appDir, "src"), { recursive: true });
      writeFileSync(
        join(appDir, "package.json"),
        JSON.stringify({
          name: "@sestina/desktop",
          exports: { ".": "./src/index.ts" },
        }),
      );
      writeFileSync(
        join(appDir, "src", "index.ts"),
        'import { core } from "@sestina/core/src/deep-internal";\nexport const app = core;\n',
      );
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(
      /cross-package.*subpath|imports.*"@sestina\/core\/src\//i,
    );
  });

  // 6. Side-effect import with subpath → MUST FAIL
  it("6. rejects side-effect import with subpath", () => {
    const r = runShapeCheck("side-effect-subpath", (root) => {
      createValidPackage(
        root,
        "packages/foo",
        "@sestina/foo",
        "export const FOO = 1;\n",
      );
      createValidPackage(
        root,
        "packages/bar",
        "@sestina/bar",
        'import "@sestina/foo/internal/setup";\nexport const BAR = 1;\n',
      );
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(
      /cross-package.*subpath|imports.*"@sestina\/foo\/internal\//i,
    );
  });

  // 7. Renderer importing forbidden dependencies → MUST FAIL
  it("7. rejects renderer importing core/storage/secrets/providers", () => {
    const r = runShapeCheck("renderer-core", (root) => {
      createValidPackage(
        root,
        "packages/core",
        "@sestina/core",
        "export const coreFn = () => {};\n",
      );
      const renderDir = join(root, "apps", "desktop");
      mkdirSync(join(renderDir, "renderer"), { recursive: true });
      mkdirSync(join(renderDir, "src"), { recursive: true });
      writeFileSync(
        join(renderDir, "package.json"),
        JSON.stringify({
          name: "@sestina/desktop",
          exports: { ".": "./src/index.ts" },
        }),
      );
      writeFileSync(
        join(renderDir, "src", "index.ts"),
        "export const main = 1;\n",
      );
      writeFileSync(
        join(renderDir, "renderer", "App.tsx"),
        'import { coreFn } from "@sestina/core";\ncoreFn();\n',
      );
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/renderer.*must not depend on.*core/i);
  });

  // 7b. Renderer importing another forbidden dep
  it("7b. rejects renderer importing secrets via subpath", () => {
    const r = runShapeCheck("renderer-secrets", (root) => {
      createValidPackage(
        root,
        "packages/secrets",
        "@sestina/secrets",
        "export const secret = 1;\n",
      );
      const renderDir = join(root, "apps", "desktop");
      mkdirSync(join(renderDir, "renderer"), { recursive: true });
      mkdirSync(join(renderDir, "src"), { recursive: true });
      writeFileSync(
        join(renderDir, "package.json"),
        JSON.stringify({
          name: "@sestina/desktop",
          exports: { ".": "./src/index.ts" },
        }),
      );
      writeFileSync(
        join(renderDir, "src", "index.ts"),
        "export const main = 1;\n",
      );
      writeFileSync(
        join(renderDir, "renderer", "View.tsx"),
        'import { secret } from "@sestina/secrets/leak";\n',
      );
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/renderer.*must not depend on.*secrets/i);
  });

  // 8. Unexpanded variables in release/artifacts/packaging → MUST FAIL
  it("8. rejects unexpanded template variables in release manifest", () => {
    const r = runShapeCheck("unexpanded-vars", (root) => {
      createValidPackage(
        root,
        "packages/foo",
        "@sestina/foo",
        "export const FOO = 1;\n",
      );
      const relDir = join(root, "release");
      mkdirSync(relDir, { recursive: true });
      writeFileSync(
        join(relDir, "manifest.json"),
        JSON.stringify({ version: "${VERSION}", name: "sestina-${ARCH}" }),
      );
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/unexpanded variable/i);
  });

  it("8b. rejects {{ mustache }} templates in packaging", () => {
    const r = runShapeCheck("mustache-vars", (root) => {
      createValidPackage(
        root,
        "packages/foo",
        "@sestina/foo",
        "export const FOO = 1;\n",
      );
      const pkgDir = join(root, "packaging");
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(
        join(pkgDir, "installer.nsh"),
        '!define VERSION "{{version}}"\n',
      );
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/unexpanded variable/i);
  });

  it("8c. classifies a generated Vitest report separately from release manifests", () => {
    const r = runShapeCheck("report-text", (root) => {
      createValidPackage(root, "packages/foo", "@sestina/foo", "export const FOO = 1;\n");
      mkdirSync(join(root, "release/history"), { recursive: true });
      writeFileSync(join(root, "release/history/public-unit.json"), JSON.stringify({
        numTotalTestSuites: 1, numTotalTests: 1, numPassedTests: 1,
        numFailedTests: 0, success: true, testResults: [{ assertionResults: [{ title: "rejects {{ mustache }} templates" }] }],
      }));
    });
    expect(r.exitCode, r.stderr).toBe(0);
  });

  it("8d. a report-shaped release manifest still rejects template variables", () => {
    const r = runShapeCheck("report-manifest", (root) => {
      createValidPackage(root, "packages/foo", "@sestina/foo", "export const FOO = 1;\n");
      mkdirSync(join(root, "release"), { recursive: true });
      writeFileSync(join(root, "release/candidate-manifest.json"), JSON.stringify({
        version: "{{ version }}", numTotalTestSuites: 1, numTotalTests: 0, testResults: [], success: true,
      }));
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/unexpanded variable/i);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// No-placeholders negative fixture tests
// ═══════════════════════════════════════════════════════════════════════════

describe("check-no-placeholders negative fixtures", () => {
  // 9. Line with both "check-no-placeholders" AND a real PLACEHOLDER → MUST catch the real one
  it("9. catches real PLACEHOLDER on same line as check-no-placeholders reference", () => {
    const r = runPlaceholderCheck("same-line", (root) => {
      writeFileSync(
        join(root, "packages", "source.ts"),
        "// Test: check-no-placeholders should not hide a real PLACEHOLDER on the same line\n",
      );
    });
    expect(r.exitCode).not.toBe(0);
    // Must report the second "PLACEHOLDER" but not the one in "check-no-placeholders"
    expect(r.stderr).toContain("PLACEHOLDER");
    // Should still find something (the real PLACEHOLDER)
    expect(r.stderr).toMatch(/placeholder\(s\) found/i);
  });
});

describe("check-no-placeholders local archive isolation", () => {
  it("10. ignores placeholders stored under .frozen-local", () => {
    const r = runPlaceholderCheck("frozen-local", (root) => {
      const frozenDir = join(root, ".frozen-local", "pre-pivot");
      mkdirSync(frozenDir, { recursive: true });
      writeFileSync(
        join(frozenDir, "historical-notes.md"),
        "Historical material can legitimately quote a TODO marker.\n",
      );
      writeFileSync(
        join(root, "packages", "source.ts"),
        "export const activeSource = true;\n",
      );
    });

    expect(r.exitCode).toBe(0);
    expect(r.stderr).toBe("");
  });
});
