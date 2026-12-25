#!/usr/bin/env node

/**
 * check-repository-shape.mjs
 *
 * Validates the Sestina monorepo structure.
 * Exit 0 on pass, exit 1 on any failure (errors to stderr).
 *
 * Usage: node scripts/check-repository-shape.mjs [--root <path>]
 *
 * Checks performed:
 *   1. Root config files exist
 *   2. pnpm-workspace.yaml declares the three required globs
 *   3. packages/, apps/, integrations/ directories exist
 *   4. No cross-imports between apps and integrations
 *   5. Workspace globs are exact and internal-only trees are absent
 *   6. Every package directory has valid @sestina/* package.json
 *   7. Public entry points exist with real exports
 *   8. Cross-package imports use package roots, except explicitly declared
 *      public subpaths on the narrow allowlist; relative imports stay within roots
 *   9. Renderer must not depend on core/storage/secrets/providers
 *  10. No unexpanded variables in release/artifacts/packaging manifests
 *  11. No NUL bytes in text-like tracked files (git would classify them binary)
 *  12. Pilot private/build roots are ignored and contain no tracked files
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { resolve, relative, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";

// ── CLI: parse --root ──
const ARGV = process.argv.slice(2);
let ROOT = null;
for (let i = 0; i < ARGV.length; i++) {
  if (ARGV[i] === "--root" && i + 1 < ARGV.length) {
    ROOT = resolve(ARGV[i + 1]);
    break;
  }
}
if (!ROOT) {
  ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
}

// ── Helpers ──
let errors = 0;

function err(msg) {
  process.stderr.write(`[FAIL] ${msg}\n`);
  errors += 1;
}

function ok(msg) {
  process.stderr.write(`[OK]   ${msg}\n`);
}

function fileExists(relPath) {
  return existsSync(resolve(ROOT, relPath));
}

// ── YAML parsing (pnpm-workspace.yaml) ──
function readYamlWorkspace() {
  const yamlPath = resolve(ROOT, "pnpm-workspace.yaml");
  if (!existsSync(yamlPath)) return [];
  const raw = readFileSync(yamlPath, "utf8");
  const lines = raw.split("\n").filter((l) => {
    const t = l.trim();
    return t.length > 0 && !t.startsWith("#");
  });
  const globs = [];
  let inPackages = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\S/.test(line)) {
      inPackages = trimmed.startsWith("packages:");
      continue;
    }
    if (inPackages) {
      const m = trimmed.match(/^-\s*["'](.+?)["']/);
      if (m) globs.push(m[1]);
    }
  }
  return globs;
}

// ── Directory listing ──
function dirsUnder(relPath) {
  const full = resolve(ROOT, relPath);
  if (!existsSync(full)) return [];
  try {
    return readdirSync(full, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
}

// ── Package metadata ──
function readPackageJson(relDir) {
  const pj = resolve(ROOT, relDir, "package.json");
  if (!existsSync(pj)) return null;
  try {
    return JSON.parse(readFileSync(pj, "utf8"));
  } catch {
    return null;
  }
}

function readPackageName(relDir) {
  const pj = readPackageJson(relDir);
  return pj?.name || null;
}

// ── File walking ──
const WALK_SKIP = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".turbo",
  ".pnpm-store",
  ".git",
  ".release-ri42-staging",
  "pilot-dist",
  "pilot-private",
]);

function* walkFiles(relDir) {
  const full = resolve(ROOT, relDir);
  if (!existsSync(full)) return;
  const base = relDir.split(/[/\\]/).pop();
  if (base && WALK_SKIP.has(base)) return;
  let entries;
  try {
    entries = readdirSync(full, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (WALK_SKIP.has(e.name)) continue;
      yield* walkFiles(`${relDir}/${e.name}`);
    } else if (e.isFile()) {
      yield `${relDir}/${e.name}`;
    }
  }
}

// ── Import extraction (static, side-effect, dynamic, export-from) ──
// Captures:
//   import 'foo'          → side-effect
//   import x from 'foo'   → static
//   import('foo')         → dynamic
//   export * from 'foo'   → re-export
//   export { x } from 'foo' → re-export
function extractImports(fileRel) {
  const full = resolve(ROOT, fileRel);
  try {
    const src = readFileSync(full, "utf8");
    const specs = new Set();
    // Side-effect import: import "..." or import '...'
    for (const m of src.matchAll(/import\s+['"]([^'"]+)['"]\s*;?/g)) {
      if (m[1]) specs.add(m[1]);
    }
    // Static import / export-from: from "..."
    for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      if (m[1]) specs.add(m[1]);
    }
    // Dynamic import: import("...") or import('...')
    for (const m of src.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      if (m[1]) specs.add(m[1]);
    }
    return specs;
  } catch {
    return new Set();
  }
}

// ── Resolve relative import to absolute path, detect if it escapes package ──
function relativeImportEscapesPackage(
  importingFileRel,
  importSpec,
  pkgRootRel,
) {
  if (!importSpec.startsWith(".")) return false; // not a relative import
  const fileDir = dirname(resolve(ROOT, importingFileRel));
  const resolved = resolve(fileDir, importSpec);
  const pkgRoot = resolve(ROOT, pkgRootRel);
  // Use path.relative to determine whether `resolved` stays inside `pkgRoot`.
  // If the result starts with `..`, the import escapes the package boundary.
  const rel = relative(pkgRoot, resolved);
  if (rel.startsWith(".." + sep) || rel === "..") return true;
  // Also check common extension / index resolutions
  const candidates = [
    `${resolved}.ts`,
    `${resolved}.tsx`,
    `${resolved}.js`,
    `${resolved}/index.ts`,
    `${resolved}/index.tsx`,
    `${resolved}/index.js`,
  ];
  for (const c of candidates) {
    if (existsSync(c)) {
      const relC = relative(pkgRoot, c);
      if (relC.startsWith(".." + sep) || relC === "..") return true;
    }
  }
  return false;
}

// ── Collect all package directories from packages/, apps/, integrations/ ──
function collectAllPackageDirs() {
  const result = [];
  for (const category of ["packages", "apps", "integrations"]) {
    const dirs = dirsUnder(category);
    for (const d of dirs) {
      const pkgDir = `${category}/${d}`;
      const name = readPackageName(pkgDir);
      if (name) {
        result.push({ dir: pkgDir, name, category });
      }
    }
  }
  return result;
}

// ── Build map from package name → package root directory ──
function buildPackageMap(allPkgs) {
  const map = new Map();
  for (const p of allPkgs) {
    map.set(p.name, p);
  }
  return map;
}

// ═══════════════════════════════════════════════════════════════════════════
// Check 1 — Root config files
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write("=== Check 1: Root config files ===\n");
const REQUIRED_ROOT_FILES = [
  "package.json",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "vitest.config.ts",
  "eslint.config.mjs",
  ".npmrc",
  ".node-version",
];
for (const f of REQUIRED_ROOT_FILES) {
  fileExists(f) ? ok(f) : err(`Missing root config file: ${f}`);
}

// ═══════════════════════════════════════════════════════════════════════════
// Check 2 — pnpm-workspace.yaml globs
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write("\n=== Check 2: pnpm-workspace.yaml globs ===\n");
const REQUIRED_GLOBS = ["packages/*", "apps/*", "integrations/*"];
let workspaceGlobs = [];
if (fileExists("pnpm-workspace.yaml")) {
  workspaceGlobs = readYamlWorkspace();
  for (const g of REQUIRED_GLOBS) {
    workspaceGlobs.includes(g)
      ? ok(`workspace glob declared: ${g}`)
      : err(`Missing workspace glob: ${g}`);
  }
} else {
  err("Cannot read pnpm-workspace.yaml (file missing)");
}

// ═══════════════════════════════════════════════════════════════════════════
// Check 3 — Required directories
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write("\n=== Check 3: Required directories ===\n");
for (const d of ["packages", "apps", "integrations"]) {
  const full = resolve(ROOT, d);
  if (existsSync(full) && statSync(full).isDirectory()) {
    ok(`${d}/ exists`);
  } else {
    err(`${d}/ directory is missing`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Check 4 — Cross-imports between apps/integrations
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write(
  "\n=== Check 4: Cross-imports between apps/integrations ===\n",
);
const allPkgs = collectAllPackageDirs();
const pkgMap = buildPackageMap(allPkgs);

const CROSS_CATEGORY_IMPORT_ALLOWLIST = new Map([
  ["@sestina/cli", new Set(["@sestina/mcp", "@sestina/skills"])],
  ["@sestina/research-room", new Set(["@sestina/mcp"])],
]);

// These shared RI-51/RI-52 fixtures predate package-local visual servers. Keep
// each test-only escape explicit; production source remains subject to the
// normal package boundary and new tests must use public package entry points.
const TEST_FIXTURE_RELATIVE_IMPORT_ALLOWLIST = new Set([
  "apps/research-room/test/ri52-api.test.ts::../../../tests/helpers/ri52-runtime.js",
  "apps/research-room/test/ri52-visual-server.ts::../../../tests/helpers/ri51-project.js",
  "apps/research-room/test/ri52-visual-server.ts::../../../tests/helpers/ri52-runtime.js",
]);

function checkCategoryCrossImports(catDir, catLabel, otherNames) {
  const dirs = dirsUnder(catDir);
  for (const d of dirs) {
    const pkgDir = `${catDir}/${d}`;
    const ownName = readPackageName(pkgDir);
    for (const f of walkFiles(pkgDir)) {
      if (!/\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/.test(f)) continue;
      for (const imp of extractImports(f)) {
        const target = imp.match(/^(@sestina\/[^/]+)/)?.[1] ?? imp;
        if (
          otherNames.has(target) &&
          target !== ownName &&
          !CROSS_CATEGORY_IMPORT_ALLOWLIST.get(ownName)?.has(target)
        ) {
          err(
            `${f} imports "${imp}" — cross-import between ${catLabel} packages is forbidden`,
          );
        }
      }
    }
  }
}

const appNames = new Set();
const integrationNames = new Set();
for (const p of allPkgs) {
  if (p.category === "apps") appNames.add(p.name);
  else if (p.category === "integrations") integrationNames.add(p.name);
}

checkCategoryCrossImports("apps", "apps/", integrationNames);
checkCategoryCrossImports("apps", "apps/", appNames);
checkCategoryCrossImports("integrations", "integrations/", appNames);
checkCategoryCrossImports("integrations", "integrations/", integrationNames);

if (dirsUnder("apps").length === 0 && dirsUnder("integrations").length === 0) {
  ok("No app or integration packages to check for cross-imports");
}

// ═══════════════════════════════════════════════════════════════════════════
// Check 5 — Exact public workspace and internal-only tree exclusion
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write("\n=== Check 5: Exact public workspace ===\n");
if (JSON.stringify(workspaceGlobs) === JSON.stringify(REQUIRED_GLOBS)) {
  ok("workspace declares only packages, apps, and integrations");
} else {
  err(`workspace globs must be exact: ${REQUIRED_GLOBS.join(", ")}`);
}
for (const internalPath of [
  "docs/execution",
  "docs/history",
  "docs/pivot-inputs",
  "docs/product-exploration",
  "spikes",
]) {
  if (existsSync(resolve(ROOT, internalPath))) {
    err(`internal-only tree is present: ${internalPath}`);
  } else {
    ok(`internal-only tree is absent: ${internalPath}`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Check 6 — @sestina/ package naming
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write("\n=== Check 6: @sestina/ package naming ===\n");
const pkgsDirs = dirsUnder("packages");
if (pkgsDirs.length === 0) {
  err("No packages found under packages/");
} else {
  for (const d of pkgsDirs) {
    const pj = readPackageJson(`packages/${d}`);
    if (!pj) {
      err(`packages/${d}/ missing or invalid package.json`);
      continue;
    }
    if (!pj.name) {
      err(`packages/${d}/package.json has no "name" field`);
      continue;
    }
    if (!pj.name.startsWith("@sestina/")) {
      err(
        `packages/${d}/package.json name is "${pj.name}" — must start with @sestina/`,
      );
    } else {
      ok(pj.name);
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Check 7 — Public entry points (real exports + package.json exports field)
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write("\n=== Check 7: Public exports ===\n");

// Detect real export keyword (not just "export" inside a comment or string)
function hasRealExports(content) {
  // Remove block comments
  const noBlockComments = content.replace(/\/\*[\s\S]*?\*\//g, "");
  // Remove line comments
  const lines = noBlockComments.split("\n");
  const noComments = lines
    .map((l) => {
      const commentIdx = l.indexOf("//");
      return commentIdx >= 0 ? l.slice(0, commentIdx) : l;
    })
    .join("\n");
  // Remove string literals (simple heuristic: anything between quotes)
  const noStrings = noComments
    .replace(/'[^']*'/g, "")
    .replace(/"[^"]*"/g, "")
    .replace(/`[^`]*`/g, "");
  // Now check for real export keyword
  return /\bexport\b/.test(noStrings);
}

for (const pkg of dirsUnder("packages")) {
  const pkgDir = `packages/${pkg}`;
  const pj = readPackageJson(pkgDir);
  if (!pj) continue;

  // A. Verify src/index.ts exists with real exports
  const indexPath = resolve(ROOT, pkgDir, "src", "index.ts");
  if (!existsSync(indexPath)) {
    err(`${pkgDir}/ missing public entry point src/index.ts`);
    continue;
  }
  const content = readFileSync(indexPath, "utf8");
  if (!hasRealExports(content)) {
    err(
      `${pkgDir}/src/index.ts has no real export statements (comment-only "export" not accepted)`,
    );
  } else {
    ok(`${pkgDir} has real public exports in src/index.ts`);
  }

  // B. Verify package.json exports field points to public entry
  if (!pj.exports) {
    err(`${pkgDir}/package.json missing "exports" field`);
  } else if (typeof pj.exports === "string") {
    // Single export
    if (
      !pj.exports.endsWith("src/index.ts") &&
      !pj.exports.endsWith("src/index.js")
    ) {
      err(
        `${pkgDir}/package.json exports "${pj.exports}" does not point to src/index`,
      );
    }
  } else if (typeof pj.exports === "object") {
    const dot = pj.exports["."];
    if (!dot) {
      err(`${pkgDir}/package.json exports missing "." entry`);
    } else {
      const dotPath =
        typeof dot === "string"
          ? dot
          : dot?.import || dot?.require || dot?.default || "";
      if (dotPath && !dotPath.includes("src/index")) {
        err(
          `${pkgDir}/package.json exports "." → "${dotPath}" does not point to src/index`,
        );
      }
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Check 8 — Cross-package imports: no subpaths, no relative escapes
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write("\n=== Check 8: Cross-package boundary violations ===\n");

const allPkgDirs = collectAllPackageDirs();
const allNames = new Set(allPkgDirs.map((p) => p.name));
const PUBLIC_SUBPATH_IMPORT_ALLOWLIST = new Set([
  "@sestina/cli::@sestina/skills/research-integrity",
]);
let boundaryErrors = 0;

for (const pkg of allPkgDirs) {
  for (const fileRel of walkFiles(pkg.dir)) {
    if (!/\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/.test(fileRel)) continue;
    const imports = extractImports(fileRel);

    for (const imp of imports) {
      // ── Cross-package bare specifier checks ──
      if (imp.startsWith("@sestina/")) {
        // Self-reference is fine
        if (imp === pkg.name) continue;

        // Does it reference a known package?
        const slashIdx = imp.indexOf("/", "@sestina/".length);
        if (slashIdx >= 0) {
          // imp has a subpath: @sestina/foo/sub/path
          const targetPkg =
            "@sestina/" + imp.slice("@sestina/".length, slashIdx);
          if (allNames.has(targetPkg)) {
            const target = allPkgDirs.find((candidate) => candidate.name === targetPkg);
            const targetPath = target && readPackageJson(target.dir)?.exports?.[`./${imp.slice(slashIdx + 1)}`];
            if (PUBLIC_SUBPATH_IMPORT_ALLOWLIST.has(`${pkg.name}::${imp}`) &&
                typeof targetPath === "string" && targetPath.startsWith("./") &&
                fileExists(`${target.dir}/${targetPath}`)) continue;
            err(
              `${fileRel} imports "${imp}" — cross-package imports must use the package name or an explicitly permitted public subpath. Use "${targetPkg}" instead.`,
            );
            boundaryErrors++;
          }
          // Unknown package — fall through to general check
        }
        // Exact package name match is fine
      }

      // ── Relative imports that cross package roots ──
      if (imp.startsWith(".")) {
        const fixtureException = TEST_FIXTURE_RELATIVE_IMPORT_ALLOWLIST.has(
          `${fileRel}::${imp}`,
        );
        if (
          relativeImportEscapesPackage(fileRel, imp, pkg.dir) &&
          !fixtureException
        ) {
          err(
            `${fileRel} imports "${imp}" — relative import escapes package root "${pkg.dir}"`,
          );
          boundaryErrors++;
        }
      }
    }
  }
}

if (boundaryErrors === 0) {
  ok("No cross-package boundary violations detected");
}

// ═══════════════════════════════════════════════════════════════════════════
// Check 9 — Renderer dependency restrictions
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write("\n=== Check 9: Renderer dependency restrictions ===\n");

const FORBIDDEN_RENDERER_DEPS = [
  "@sestina/core",
  "@sestina/storage",
  "@sestina/secrets",
  "@sestina/providers",
];

let rendererErrors = 0;
for (const pkg of allPkgDirs) {
  for (const fileRel of walkFiles(pkg.dir)) {
    if (!/[\/\\]renderer[\/\\]/.test(fileRel)) continue;
    if (!/\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/.test(fileRel)) continue;
    for (const imp of extractImports(fileRel)) {
      for (const forbidden of FORBIDDEN_RENDERER_DEPS) {
        if (imp === forbidden || imp.startsWith(forbidden + "/")) {
          err(
            `${pkg.dir}/${fileRel} imports "${imp}" — renderer must not depend on ${forbidden}`,
          );
          rendererErrors++;
        }
      }
    }
  }
}

if (rendererErrors === 0) {
  ok("No renderer dependency violations detected");
}

// ═══════════════════════════════════════════════════════════════════════════
// Check 10 — No unexpanded variables in release/artifacts/packaging
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write("\n=== Check 10: Unexpanded variables ===\n");

const UNEXPANDED_PATTERNS = [/\$\{[A-Z_]+\}/, /\{\{.*?\}\}/, /<%.*?%>/];

let unexpandedErrors = 0;
function checkUnexpanded(dirRel) {
  if (!existsSync(resolve(ROOT, dirRel))) return;
  for (const fileRel of walkFiles(dirRel)) {
    if (
      !/\.(json|ya?ml|xml|toml|nsh|plist|desktop|cfg|ini|template)$/.test(
        fileRel,
      )
    )
      continue;
    try {
      const content = readFileSync(resolve(ROOT, fileRel), "utf8");
      // Generated Vitest evidence has a different responsibility from shipping
      // manifests. Classify both its exact report filename and report envelope;
      // a manifest cannot opt out merely by adding report-shaped properties.
      if (/\/(public-unit|agent-cycle|foundation)\.json$/.test(fileRel)) {
        let report;
        try { report = JSON.parse(content); } catch { /* Malformed reports still undergo placeholder scanning. */ }
        if (report && Number.isSafeInteger(report.numTotalTestSuites) && Number.isSafeInteger(report.numTotalTests) &&
          Number.isSafeInteger(report.numPassedTests) && Number.isSafeInteger(report.numFailedTests) &&
          typeof report.success === "boolean" && Array.isArray(report.testResults) &&
          !["version", "artifacts", "files", "checksum", "sourceCommit"].some(key => Object.hasOwn(report, key))) continue;
      }
      for (const p of UNEXPANDED_PATTERNS) {
        const m = p.exec(content);
        if (m) {
          err(`${fileRel} contains unexpanded variable: ${m[0]}`);
          unexpandedErrors++;
          break;
        }
      }
    } catch {
      /* skip */
    }
  }
}

checkUnexpanded("release");
checkUnexpanded("artifacts");
checkUnexpanded("packaging");

if (unexpandedErrors === 0) {
  ok("No unexpanded variables detected in release/artifacts/packaging");
}

// ═══════════════════════════════════════════════════════════════════════════
// Check 11 — No NUL bytes in text-like tracked files
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write("\n=== Check 11: NUL bytes in text-like files ===\n");

// Media/binary asset extensions that legitimately contain NUL bytes.
const BINARY_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "ico",
  "icns",
  "webp",
  "bmp",
  "tif",
  "tiff",
  "woff",
  "woff2",
  "ttf",
  "otf",
  "eot",
  "mp3",
  "mp4",
  "wav",
  "ogg",
  "webm",
  "avi",
  "mov",
  "pdf",
  "zip",
  "whl", // Python wheel archives use the binary ZIP container format.
  "docx", // OOXML documents are binary ZIP containers, not source text.
  "gz",
  "tar",
  "bz2",
  "xz",
  "7z",
  "rar",
  "dll",
  "exe",
  "so",
  "dylib",
  "wasm",
  "node",
  "db",
  "sqlite",
  "snap",
  "asar",
  "pak",
]);

let nulErrors = 0;
// Explicit local design-reference inputs are not Sestina product files. Keep
// checking every tracked file there, and every other untracked product file.
// Failure to inspect the Git index fails closed; non-Git fixtures scan all files.
const localReferenceRoots = ["ZCode-main", "minimax-code-main", "pi-main"];
let trackedReferences;
let localScratch = false;
if (existsSync(resolve(ROOT, ".git"))) {
  const tracked = spawnSync("git", ["-C", ROOT, "ls-files", "-z", "--", ...localReferenceRoots, "temp/"], {encoding:"utf8",windowsHide:true});
  if (tracked.status !== 0) err("Unable to verify local reference input boundaries");
  else trackedReferences = new Set(tracked.stdout.split("\0").filter(Boolean));
  if (trackedReferences && ![...trackedReferences].some(name => name.startsWith("temp/")) && fileExists("temp")) {
    const ignored = spawnSync("git", ["-C", ROOT, "check-ignore", "-v", "--", "temp/"], {encoding:"utf8",windowsHide:true});
    if (ignored.status !== 0 && ignored.status !== 1) err("Unable to verify the root scratch directory");
    localScratch = ignored.status === 0 && /^\.gitignore:\d+:\/?temp\/\ttemp\/\r?\n?$/.test(ignored.stdout);
  }
}

// Desktop evidence contains binary files without an asset extension. Do not
// exclude the directory, general log files, temporary files or source files.
// Recognize a binary only inside Git-confirmed, untracked local scratch.
function localBinaryKind(path, bytes) {
  if (!localScratch || !path.startsWith("temp/") || bytes.length < 4) return null;
  const header = bytes.readUInt32LE(0);
  const blob = path.match(/\/\.sestina\/materials\/blobs\/([0-9a-f]{64})$/);
  if (blob || /\/\.sestina-handoff-[\da-f-]{36}\.tmp$/i.test(path)) {
    if (header !== 0x04034b50 || bytes.length < 52 || bytes.readUInt32LE(bytes.length - 22) !== 0x06054b50) return null;
    if (blob && createHash("sha256").update(bytes).digest("hex") !== blob[1]) return null;
    return "local ZIP container";
  }
  if (path.includes("/.sestina/") && /\.sqlite-(shm|wal)$/.test(path)) {
    if (!fileExists(path.slice(0, -4))) return null;
    const valid = path.endsWith("-wal") ? [0x377f0682, 0x377f0683].includes(bytes.readUInt32BE(0))
      : bytes.length >= 32768 && header === 3007000;
    return valid ? "SQLite sidecar" : null;
  }
  const font = path.match(/\/standard_fonts\/([\w.-]+\.pfb)$/);
  if (font) {
    const packaged = resolve(ROOT, "apps/research-room/node_modules/pdfjs-dist/standard_fonts", font[1]);
    return existsSync(packaged) && readFileSync(packaged).equals(bytes) ? "packaged PDF font" : null;
  }
  // Chromium profile files: require both the owning component's path and a binary header.
  if (/\/[\w-]+\.bdic$/.test(path) && bytes.toString("ascii", 0, 4) === "BDic") return "binary dictionary";
  if (/\/(Network\/Trust Tokens|Shared Dictionary\/db)$/.test(path) &&
      bytes.toString("ascii", 0, 16) === "SQLite format 3\0") return "profile SQLite";
  if (/\/Local Storage\/leveldb\/(\d+\.log|MANIFEST-\d+)$/.test(path) &&
      fileExists(dirname(path) + "/CURRENT") && bytes.length >= 7 &&
      bytes[6] === 1 && bytes.readUInt16LE(4) <= bytes.length - 7) return "profile LevelDB";
  if (/\/(Code Cache\/(js|wasm)|Shared Dictionary\/cache)\/index$/.test(path) &&
      header === 0xa7725c30) return "profile cache";
  if (/\/(Code Cache\/(js|wasm)|Shared Dictionary\/cache)\/index-dir\/the-real-index$/.test(path) &&
      header + 8 === bytes.length && fileExists(dirname(dirname(path)) + "/index")) return "profile cache";
  if (/\/(DawnGraphiteCache|DawnWebGPUCache|GPUCache)\/(index|data_\d+)$/.test(path) &&
      header === (path.endsWith("/index") ? 0xc103cac3 : 0xc104cac3)) return "profile GPU cache";
  return null;
}
const localBinaries = new Map();
// Git classifies a file as binary when a NUL appears within the first 8000
// bytes; scan that window only, mirroring git's own heuristic.
for (const fileRel of walkFiles(".")) {
  const repositoryPath = fileRel.slice(2);
  if (trackedReferences && localReferenceRoots.some(root=>repositoryPath.startsWith(root+"/")) && !trackedReferences.has(repositoryPath)) continue;
  // Root release artifacts are generated, ignored binaries. Check 10 still
  // walks release manifests explicitly so template variables cannot escape.
  if (fileRel.startsWith("./release/")) continue;
  // Local acceptance profiles and generated evidence are not product inputs.
  // Actual packaged bytes are scanned by the artifact verifier.
  if (fileRel.startsWith("./.tmp/")) continue;
  const ext = fileRel.split(".").pop()?.toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) continue;
  let buf;
  try {
    buf = readFileSync(resolve(ROOT, fileRel));
  } catch {
    continue;
  }
  const window = buf.subarray(0, Math.min(8000, buf.length));
  if (window.includes(0)) {
    const kind = localBinaryKind(repositoryPath, buf);
    if (kind) {
      localBinaries.set(kind, (localBinaries.get(kind) ?? 0) + 1);
      continue;
    }
    err(
      `${fileRel} contains a NUL byte — git classifies the file as binary; remove it`,
    );
    nulErrors++;
  }
}

for (const [kind, count] of localBinaries) ok("Identified untracked local binary files: " + kind + " (" + count + ")");
if (nulErrors === 0) {
  ok("No NUL bytes in text-like files");
}

// ═══════════════════════════════════════════════════════════════════════════
// Check 12 — Pilot private/build roots stay outside version control
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write(
  "\n=== Check 12: Pilot private/build roots are untracked ===\n",
);
if (!existsSync(resolve(ROOT, ".git"))) {
  ok("Pilot tracked-root check skipped for non-Git fixture root");
} else {
  const gitignore = readFileSync(resolve(ROOT, ".gitignore"), "utf8")
    .split(/\r?\n/u)
    .map((line) => line.trim());
  for (const pattern of ["/pilot-private/", "/pilot-dist/"]) {
    if (gitignore.includes(pattern)) ok(`.gitignore contains ${pattern}`);
    else err(`.gitignore must contain ${pattern}`);
  }
  const trackedPilotRoots = spawnSync(
    "git",
    ["-C", ROOT, "ls-files", "--", "pilot-private", "pilot-dist"],
    { encoding: "utf8", windowsHide: true },
  );
  if (trackedPilotRoots.status !== 0) {
    err("Unable to verify tracked Pilot private/build roots");
  } else if (trackedPilotRoots.stdout.trim().length > 0) {
    err("pilot-private/ or pilot-dist/ contains tracked files");
  } else {
    ok("pilot-private/ and pilot-dist/ contain no tracked files");
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Summary
// ═══════════════════════════════════════════════════════════════════════════
process.stderr.write("\n========================================\n");
if (errors > 0) {
  process.stderr.write(`[RESULT] ${errors} error(s) found\n`);
  process.exit(1);
} else {
  process.stderr.write("[RESULT] All checks passed\n");
  process.exit(0);
}
