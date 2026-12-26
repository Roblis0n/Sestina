import { execFileSync, spawnSync } from "node:child_process";
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  unlink,
  readFile,
  realpath,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { openProjectReader } from "../src/project-reader.js";
import {
  canonicalPathWithin,
  resolveProjectStatePaths,
} from "../src/security/path-guard.js";
import {
  createProjectFixture,
  FIXTURE_PREFIX,
  removeProjectFixture,
} from "./fixture.js";

const cleanup: string[] = [];
const TEST_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = resolve(TEST_DIRECTORY, "../../..");
const FILE_SYMLINK_FIXTURE_HELPER = resolve(
  REPOSITORY_ROOT,
  "scripts/mcp-state-symlink-fixture.mjs",
);

// Opt in only for linked Windows worktrees without file-symlink privileges.
// The helper has no caller-supplied paths. Verify the primary checkout's
// helper against this checkout before invoking its fixed test-only operations.
async function fixtureLocation() {
  if (process.env.SESTINA_MCP_PRIMARY_FIXTURE !== "1")
    return { root: REPOSITORY_ROOT, helper: FILE_SYMLINK_FIXTURE_HELPER };
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: REPOSITORY_ROOT,
      encoding: "utf8",
      windowsHide: true,
    }).trim();
  const common = resolve(
    git("rev-parse", "--path-format=absolute", "--git-common-dir"),
  );
  const root = dirname(common);
  const primary = git("worktree", "list", "--porcelain", "-z").split("\0")[0];
  if (
    !primary?.startsWith("worktree ") ||
    resolve(primary.slice(9)) !== root ||
    common !== join(root, ".git") ||
    (await realpath(common)) !== common
  )
    throw Error("unexpected_fixture_repository");
  const helper = join(root, "scripts", "mcp-state-symlink-fixture.mjs");
  if (
    (await realpath(helper)) !== helper ||
    !(await readFile(helper)).equals(
      await readFile(FILE_SYMLINK_FIXTURE_HELPER),
    )
  )
    throw Error("fixture_helper_mismatch");
  return { root, helper };
}

function assertOrdinaryWindowsToken(): void {
  if (process.platform !== "win32") return;
  const script =
    "$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent()); if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 23 }";
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      encoding: "utf8",
      windowsHide: true,
    },
  );
  if (result.error || result.status === null)
    throw new Error("windows_token_check_unavailable");
  if (result.status === 23)
    throw new Error(
      "mcp_file_symlink_assertions_require_an_unprivileged_token",
    );
  if (result.status !== 0) throw new Error("windows_token_check_failed");
}

afterEach(async () => {
  for (const root of cleanup.splice(0)) await removeProjectFixture(root);
});

function options(projectRoot: string) {
  return { projectRoot, outputLimitBytes: 32_768, queryTimeoutMs: 2_000 };
}

describe.sequential("@sestina/mcp project path security", () => {
  it("rejects a .sestina junction or symlink whose canonical target escapes the project", async () => {
    const outside = await createProjectFixture();
    const project = await mkdtemp(join(tmpdir(), FIXTURE_PREFIX));
    cleanup.push(project, outside.root);
    await symlink(
      join(outside.root, ".sestina"),
      join(project, ".sestina"),
      process.platform === "win32" ? "junction" : "dir",
    );

    const result = await openProjectReader(options(project));
    if (result.ok) result.value.close();
    expect(result).toMatchObject({
      ok: false,
      error: { code: "project_state_unavailable" },
    });
    expect(JSON.stringify(result)).not.toContain(project);
    expect(JSON.stringify(result)).not.toContain(outside.root);
  });

  it("rejects a state.sqlite symlink whose canonical target escapes the project", async () => {
    assertOrdinaryWindowsToken();

    let projectRoot: string;
    let outsideDatabasePath: string;
    let outsideProjectRoot: string;
    let usingPreparedFixture = false;
    let fixture = {
      root: REPOSITORY_ROOT,
      helper: FILE_SYMLINK_FIXTURE_HELPER,
    };
    let releaseFixture: (() => Promise<void>) | undefined;
    const outside = await createProjectFixture();
    outsideProjectRoot = outside.root;
    const project = await mkdtemp(join(tmpdir(), FIXTURE_PREFIX));
    cleanup.push(project, outside.root);
    await mkdir(join(project, ".sestina"));
    let restoreFailed = false;
    try {
      try {
        const linkPath = join(project, ".sestina", "state.sqlite");
        await symlink(outside.databasePath, linkPath, "file");
        expect((await lstat(linkPath)).isSymbolicLink()).toBe(true);
        expect(await realpath(linkPath)).toBe(
          await realpath(outside.databasePath),
        );
        projectRoot = project;
        outsideDatabasePath = outside.databasePath;
      } catch (error) {
        const code =
          error && typeof error === "object" && "code" in error
            ? error.code
            : undefined;
        if (
          process.platform !== "win32" ||
          (code !== "EPERM" && code !== "EACCES")
        )
          throw error;
        fixture = await fixtureLocation();
        let prepared: {
          readonly projectRelative: string;
          readonly outsideProjectRelative: string;
          readonly targetRelative: string;
        };
        try {
          const output = spawnSync(
            process.execPath,
            [fixture.helper, "verify"],
            {
              cwd: fixture.root,
              encoding: "utf8",
              windowsHide: true,
            },
          );
          if (output.error || output.status !== 0)
            throw new Error("fixture_not_verified", {
              cause: error,
            });
          prepared = JSON.parse(output.stdout) as typeof prepared;
          if (
            prepared.projectRelative !==
              ".tmp/mcp-state-sqlite-file-symlink-negative-control-20261007/project" ||
            prepared.outsideProjectRelative !==
              ".tmp/mcp-state-sqlite-file-symlink-negative-control-20261007/outside-project" ||
            prepared.targetRelative !==
              ".tmp/mcp-state-sqlite-file-symlink-negative-control-20261007/outside-project/.sestina/state.sqlite"
          ) {
            throw new Error("fixture_identity_mismatch", { cause: error });
          }
        } catch (error) {
          throw new Error(
            "windows_file_symlink_fixture_required: run the fixed fixture helper create operation with a token that can create file symlinks, then rerun this test without elevation",
            { cause: error },
          );
        }
        projectRoot = resolve(fixture.root, prepared.projectRelative);
        outsideProjectRoot = resolve(
          fixture.root,
          prepared.outsideProjectRelative,
        );
        outsideDatabasePath = resolve(fixture.root, prepared.targetRelative);
        const lockPath = join(
          fixture.root,
          ".tmp",
          "mcp-state-sqlite-negative-control.lock",
        );
        const lock = await open(lockPath, "wx");
        releaseFixture = async () => {
          await lock.close();
          await unlink(lockPath);
        };

        const marker = await lstat(outsideDatabasePath);
        if (!marker.isFile() || marker.isSymbolicLink()) {
          throw new Error("fixture_target_not_plain_file", { cause: error });
        }
        const manifest = join(dirname(projectRoot), "fixture.json");
        if (
          marker.nlink !== 1 ||
          (await lstat(manifest)).nlink !== 1 ||
          (await readFile(outsideDatabasePath, "utf8")) !==
            "Synthetic MCP path-guard fixture; not a database.\n"
        )
          throw Error("fixture_target_not_idle", { cause: error });
        const initialManifest = await readFile(manifest);
        const release = releaseFixture;
        releaseFixture = async () => {
          try {
            expect(await readFile(manifest)).toEqual(initialManifest);
            expect(await readFile(outsideDatabasePath, "utf8")).toBe(
              "Synthetic MCP path-guard fixture; not a database.\n",
            );
          } finally {
            await release();
          }
        };
        usingPreparedFixture = true;
        await writeFile(
          outsideDatabasePath,
          await readFile(outside.databasePath),
        );
        const recorded = spawnSync(
          process.execPath,
          [fixture.helper, "record-target"],
          { cwd: fixture.root, encoding: "utf8", windowsHide: true },
        );
        if (recorded.error || recorded.status !== 0) {
          throw new Error("fixture_sqlite_target_record_failed", {
            cause: error,
          });
        }
      }

      const directReader = await openProjectReader(options(outsideProjectRoot));
      expect(directReader.ok).toBe(true);
      if (directReader.ok) {
        const directResult = await directReader.value.readResearchContext();
        directReader.value.close();
        expect(directResult.ok).toBe(true);
      }

      const linkPath = join(projectRoot, ".sestina", "state.sqlite");
      const canonicalProject = await realpath(projectRoot);
      const canonicalTarget = await realpath(outsideDatabasePath);
      expect((await lstat(linkPath)).isSymbolicLink()).toBe(true);
      expect(await realpath(linkPath)).toBe(canonicalTarget);
      expect(canonicalPathWithin(canonicalProject, canonicalTarget)).toBe(
        false,
      );

      const result = await openProjectReader(options(projectRoot));
      if (result.ok) result.value.close();
      expect(result).toMatchObject({
        ok: false,
        error: { code: "project_state_unavailable" },
      });
      expect(JSON.stringify(result)).not.toContain(projectRoot);
      expect(JSON.stringify(result)).not.toContain(outsideProjectRoot);
      expect(JSON.stringify(result)).not.toContain(outsideDatabasePath);
    } finally {
      if (usingPreparedFixture) {
        const restored = spawnSync(
          process.execPath,
          [fixture.helper, "restore-target"],
          { cwd: fixture.root, encoding: "utf8", windowsHide: true },
        );
        restoreFailed = Boolean(restored.error) || restored.status !== 0;
      }
      await releaseFixture?.();
    }
    if (usingPreparedFixture) expect(restoreFailed).toBe(false);
  });

  it("uses canonical path.relative containment rather than a similar string prefix", () => {
    const root = join(tmpdir(), "project");
    expect(canonicalPathWithin(root, join(root, ".sestina"))).toBe(true);
    expect(
      canonicalPathWithin(root, join(tmpdir(), "project-evil", ".sestina")),
    ).toBe(false);
    expect(canonicalPathWithin(root, root)).toBe(true);
  });

  it("rejects missing roots, file roots, and a directory masquerading as state.sqlite without leaking paths", async () => {
    const fileRoot = await mkdtemp(join(tmpdir(), FIXTURE_PREFIX));
    const fakeDatabaseRoot = await mkdtemp(join(tmpdir(), FIXTURE_PREFIX));
    cleanup.push(fileRoot, fakeDatabaseRoot);
    const filePath = join(fileRoot, "not-a-directory");
    await writeFile(filePath, "x", "utf8");
    await mkdir(join(fakeDatabaseRoot, ".sestina", "state.sqlite"), {
      recursive: true,
    });

    const missing = join(tmpdir(), `${FIXTURE_PREFIX}missing-secret-target`);
    for (const [target, code] of [
      [missing, "invalid_project_root"],
      [filePath, "invalid_project_root"],
      [fakeDatabaseRoot, "project_state_unavailable"],
    ] as const) {
      const result = await resolveProjectStatePaths(target);
      expect(result).toMatchObject({ ok: false, error: { code } });
      expect(JSON.stringify(result)).not.toContain(target);
      expect(JSON.stringify(result)).not.toContain("missing-secret-target");
    }
  });
});
