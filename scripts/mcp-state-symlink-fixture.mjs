import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rmdir,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import { relative, resolve, sep } from "node:path";

const REPOSITORY_ROOT = resolve(import.meta.dirname, "..");
const TEMP_ROOT = resolve(REPOSITORY_ROOT, ".tmp");
const FIXTURE_NAME = "mcp-state-sqlite-file-symlink-negative-control-20261007";
const FIXTURE_ROOT = resolve(TEMP_ROOT, FIXTURE_NAME);
const PROJECT_ROOT = resolve(FIXTURE_ROOT, "project");
const STATE_DIRECTORY = resolve(PROJECT_ROOT, ".sestina");
const LINK_PATH = resolve(STATE_DIRECTORY, "state.sqlite");
const OUTSIDE_PROJECT_ROOT = resolve(FIXTURE_ROOT, "outside-project");
const OUTSIDE_STATE_DIRECTORY = resolve(OUTSIDE_PROJECT_ROOT, ".sestina");
const TARGET_PATH = resolve(OUTSIDE_STATE_DIRECTORY, "state.sqlite");
const MANIFEST_PATH = resolve(FIXTURE_ROOT, "fixture.json");
const PROBE_NAME = "mcp-state-sqlite-file-symlink-probe-20261007";
const PROBE_ROOT = resolve(TEMP_ROOT, PROBE_NAME);
const PROBE_PROJECT_ROOT = resolve(PROBE_ROOT, "project");
const PROBE_STATE_DIRECTORY = resolve(PROBE_PROJECT_ROOT, ".sestina");
const PROBE_LINK_PATH = resolve(PROBE_STATE_DIRECTORY, "state.sqlite");
const PROBE_TARGET_PATH = resolve(PROBE_ROOT, "outside-state.bin");
const TARGET_CONTENT = "Synthetic MCP path-guard fixture; not a database.\n";
const PROBE_CONTENT = "Synthetic symlink capability probe; not a database.\n";
const MAX_FIXTURE_DATABASE_BYTES = 64 * 1024 * 1024;
const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "ascii");

function samePath(left, right) {
  const normalizedLeft = resolve(left);
  const normalizedRight = resolve(right);
  return process.platform === "win32"
    ? normalizedLeft.toLocaleLowerCase("en-US") ===
        normalizedRight.toLocaleLowerCase("en-US")
    : normalizedLeft === normalizedRight;
}

function invariant(condition, code) {
  if (!condition) throw new Error(code);
}

async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return false;
    throw error;
  }
}

async function ensureSafeTempRoot({ create = false } = {}) {
  const canonicalRepository = await realpath(REPOSITORY_ROOT);
  invariant(
    samePath(canonicalRepository, REPOSITORY_ROOT),
    "repository_root_alias_refused",
  );
  invariant(
    TEMP_ROOT.startsWith(`${REPOSITORY_ROOT}${sep}`),
    "temp_root_outside_repository",
  );
  if (!(await exists(TEMP_ROOT))) {
    invariant(create, "temp_root_missing");
    await mkdir(TEMP_ROOT);
  }
  const metadata = await lstat(TEMP_ROOT);
  invariant(
    metadata.isDirectory() && !metadata.isSymbolicLink(),
    "temp_root_not_plain_directory",
  );
  invariant(
    samePath(await realpath(TEMP_ROOT), TEMP_ROOT),
    "temp_root_reparse_refused",
  );
}

async function ensurePlainDirectory(path) {
  const metadata = await lstat(path);
  invariant(
    metadata.isDirectory() && !metadata.isSymbolicLink(),
    "fixture_directory_not_plain",
  );
  invariant(
    samePath(await realpath(path), path),
    "fixture_directory_reparse_refused",
  );
}

function expectedManifest(
  targetSha256 = createHash("sha256")
    .update(TARGET_CONTENT, "utf8")
    .digest("hex"),
) {
  const relativeToRepository = (path) =>
    relative(REPOSITORY_ROOT, path).split(sep).join("/");
  return {
    schema: 1,
    fixture: "mcp-state-sqlite-file-symlink-negative-control",
    projectRoot: relativeToRepository(PROJECT_ROOT),
    stateDirectory: relativeToRepository(STATE_DIRECTORY),
    linkPath: relativeToRepository(LINK_PATH),
    targetPath: relativeToRepository(TARGET_PATH),
    targetSha256,
  };
}

async function hashFile(path) {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
}

async function verifyFixture() {
  await ensureSafeTempRoot();
  await ensurePlainDirectory(FIXTURE_ROOT);
  await ensurePlainDirectory(PROJECT_ROOT);
  await ensurePlainDirectory(STATE_DIRECTORY);
  await ensurePlainDirectory(OUTSIDE_PROJECT_ROOT);
  await ensurePlainDirectory(OUTSIDE_STATE_DIRECTORY);

  invariant(
    (await readdir(FIXTURE_ROOT)).sort().join("\n") ===
      ["fixture.json", "outside-project", "project"].sort().join("\n"),
    "fixture_root_contents_mismatch",
  );
  invariant(
    (await readdir(PROJECT_ROOT)).join("\n") === ".sestina",
    "project_contents_mismatch",
  );
  invariant(
    (await readdir(STATE_DIRECTORY)).join("\n") === "state.sqlite",
    "state_directory_contents_mismatch",
  );
  invariant(
    (await readdir(OUTSIDE_PROJECT_ROOT)).join("\n") === ".sestina",
    "outside_project_contents_mismatch",
  );
  invariant(
    (await readdir(OUTSIDE_STATE_DIRECTORY)).join("\n") === "state.sqlite",
    "outside_state_directory_contents_mismatch",
  );

  for (const path of [MANIFEST_PATH, TARGET_PATH]) {
    const metadata = await lstat(path);
    invariant(
      metadata.isFile() && !metadata.isSymbolicLink(),
      "fixture_regular_file_required",
    );
  }
  const linkMetadata = await lstat(LINK_PATH);
  invariant(
    linkMetadata.isSymbolicLink(),
    "state_sqlite_file_symlink_required",
  );
  invariant(
    (await stat(LINK_PATH)).isFile(),
    "state_sqlite_symlink_target_not_file",
  );
  invariant(
    samePath(await realpath(LINK_PATH), TARGET_PATH),
    "state_sqlite_symlink_target_mismatch",
  );
  const targetSha256 = await hashFile(TARGET_PATH);
  const targetBytes = await readFile(TARGET_PATH);
  const markerSha256 = expectedManifest().targetSha256;
  invariant(
    targetSha256 === markerSha256 ||
      (targetBytes.length > SQLITE_HEADER.length &&
        targetBytes.length <= MAX_FIXTURE_DATABASE_BYTES &&
        targetBytes.subarray(0, SQLITE_HEADER.length).equals(SQLITE_HEADER)),
    "fixture_target_not_marker_or_sqlite",
  );

  const manifest = JSON.parse(await readFile(MANIFEST_PATH, "utf8"));
  invariant(
    JSON.stringify(manifest) === JSON.stringify(expectedManifest(targetSha256)),
    "fixture_manifest_mismatch",
  );

  return {
    status: "verified",
    projectRelative: relative(REPOSITORY_ROOT, PROJECT_ROOT)
      .split(sep)
      .join("/"),
    outsideProjectRelative: relative(REPOSITORY_ROOT, OUTSIDE_PROJECT_ROOT)
      .split(sep)
      .join("/"),
    targetRelative: relative(REPOSITORY_ROOT, TARGET_PATH).split(sep).join("/"),
  };
}

async function createFixture() {
  await ensureSafeTempRoot({ create: true });
  invariant(
    !(await exists(FIXTURE_ROOT)),
    "fixture_root_already_exists_refused",
  );
  await mkdir(FIXTURE_ROOT);
  let projectCreated = false;
  let stateCreated = false;
  let outsideProjectCreated = false;
  let outsideStateCreated = false;
  let targetCreated = false;
  let linkCreated = false;
  let manifestCreated = false;
  try {
    await mkdir(PROJECT_ROOT);
    projectCreated = true;
    await mkdir(STATE_DIRECTORY);
    stateCreated = true;
    await mkdir(OUTSIDE_PROJECT_ROOT);
    outsideProjectCreated = true;
    await mkdir(OUTSIDE_STATE_DIRECTORY);
    outsideStateCreated = true;
    await writeFile(TARGET_PATH, TARGET_CONTENT, {
      encoding: "utf8",
      flag: "wx",
    });
    targetCreated = true;
    await symlink(TARGET_PATH, LINK_PATH, "file");
    linkCreated = true;
    await writeFile(
      MANIFEST_PATH,
      `${JSON.stringify(expectedManifest(), null, 2)}\n`,
      { encoding: "utf8", flag: "wx" },
    );
    manifestCreated = true;
    return await verifyFixture();
  } catch (error) {
    if (manifestCreated) await unlink(MANIFEST_PATH).catch(() => {});
    if (linkCreated) await unlink(LINK_PATH).catch(() => {});
    if (targetCreated) await unlink(TARGET_PATH).catch(() => {});
    if (stateCreated) await rmdir(STATE_DIRECTORY).catch(() => {});
    if (projectCreated) await rmdir(PROJECT_ROOT).catch(() => {});
    if (outsideStateCreated)
      await rmdir(OUTSIDE_STATE_DIRECTORY).catch(() => {});
    if (outsideProjectCreated)
      await rmdir(OUTSIDE_PROJECT_ROOT).catch(() => {});
    await rmdir(FIXTURE_ROOT).catch(() => {});
    throw error;
  }
}

async function updateTargetDigest(targetSha256) {
  const manifestMetadata = await lstat(MANIFEST_PATH);
  invariant(
    manifestMetadata.isFile() && !manifestMetadata.isSymbolicLink(),
    "fixture_manifest_not_plain_file",
  );
  await writeFile(
    MANIFEST_PATH,
    `${JSON.stringify(expectedManifest(targetSha256), null, 2)}\n`,
    { encoding: "utf8", flag: "w" },
  );
}

async function recordSyntheticDatabaseTarget() {
  await ensureSafeTempRoot();
  await ensurePlainDirectory(FIXTURE_ROOT);
  await ensurePlainDirectory(PROJECT_ROOT);
  await ensurePlainDirectory(STATE_DIRECTORY);
  await ensurePlainDirectory(OUTSIDE_PROJECT_ROOT);
  await ensurePlainDirectory(OUTSIDE_STATE_DIRECTORY);
  invariant(
    (await readdir(FIXTURE_ROOT)).sort().join("\n") ===
      ["fixture.json", "outside-project", "project"].sort().join("\n"),
    "fixture_root_contents_mismatch",
  );
  invariant(
    (await readdir(PROJECT_ROOT)).join("\n") === ".sestina",
    "project_contents_mismatch",
  );
  invariant(
    (await readdir(STATE_DIRECTORY)).join("\n") === "state.sqlite",
    "state_directory_contents_mismatch",
  );
  invariant(
    (await readdir(OUTSIDE_PROJECT_ROOT)).join("\n") === ".sestina",
    "outside_project_contents_mismatch",
  );
  invariant(
    (await readdir(OUTSIDE_STATE_DIRECTORY)).join("\n") === "state.sqlite",
    "outside_state_directory_contents_mismatch",
  );
  invariant(
    (await lstat(LINK_PATH)).isSymbolicLink(),
    "state_sqlite_file_symlink_required",
  );
  invariant(
    samePath(await realpath(LINK_PATH), TARGET_PATH),
    "state_sqlite_symlink_target_mismatch",
  );
  const targetMetadata = await lstat(TARGET_PATH);
  invariant(
    targetMetadata.isFile() && !targetMetadata.isSymbolicLink(),
    "fixture_regular_target_required",
  );
  const targetBytes = await readFile(TARGET_PATH);
  invariant(
    targetBytes.length > SQLITE_HEADER.length &&
      targetBytes.length <= MAX_FIXTURE_DATABASE_BYTES &&
      targetBytes.subarray(0, SQLITE_HEADER.length).equals(SQLITE_HEADER),
    "synthetic_sqlite_target_required",
  );
  const targetSha256 = await hashFile(TARGET_PATH);
  const manifestMetadata = await lstat(MANIFEST_PATH);
  invariant(
    manifestMetadata.isFile() && !manifestMetadata.isSymbolicLink(),
    "fixture_manifest_not_plain_file",
  );
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, "utf8"));
  invariant(
    JSON.stringify(manifest) ===
      JSON.stringify(expectedManifest(manifest.targetSha256)),
    "fixture_manifest_identity_mismatch",
  );
  const markerSha256 = expectedManifest().targetSha256;
  invariant(
    manifest.targetSha256 === markerSha256 ||
      manifest.targetSha256 === targetSha256,
    "fixture_manifest_target_history_mismatch",
  );
  await updateTargetDigest(targetSha256);
  return { status: "synthetic_database_recorded" };
}

async function restoreMarkerTarget() {
  await ensureSafeTempRoot();
  await ensurePlainDirectory(FIXTURE_ROOT);
  await ensurePlainDirectory(PROJECT_ROOT);
  await ensurePlainDirectory(STATE_DIRECTORY);
  await ensurePlainDirectory(OUTSIDE_PROJECT_ROOT);
  await ensurePlainDirectory(OUTSIDE_STATE_DIRECTORY);
  invariant(
    (await lstat(LINK_PATH)).isSymbolicLink(),
    "state_sqlite_file_symlink_required",
  );
  invariant(
    samePath(await realpath(LINK_PATH), TARGET_PATH),
    "state_sqlite_symlink_target_mismatch",
  );
  const targetMetadata = await lstat(TARGET_PATH);
  invariant(
    targetMetadata.isFile() && !targetMetadata.isSymbolicLink(),
    "fixture_regular_target_required",
  );
  const targetBytes = await readFile(TARGET_PATH);
  const targetSha256 = await hashFile(TARGET_PATH);
  const manifestMetadata = await lstat(MANIFEST_PATH);
  invariant(
    manifestMetadata.isFile() && !manifestMetadata.isSymbolicLink(),
    "fixture_manifest_not_plain_file",
  );
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, "utf8"));
  invariant(
    JSON.stringify(manifest) ===
      JSON.stringify(expectedManifest(manifest.targetSha256)),
    "fixture_manifest_identity_mismatch",
  );
  invariant(
    manifest.targetSha256 === targetSha256 ||
      manifest.targetSha256 === expectedManifest().targetSha256,
    "fixture_manifest_target_history_mismatch",
  );

  const markerSha256 = expectedManifest().targetSha256;
  if (targetSha256 !== markerSha256) {
    invariant(
      targetBytes.length > SQLITE_HEADER.length &&
        targetBytes.length <= MAX_FIXTURE_DATABASE_BYTES &&
        targetBytes.subarray(0, SQLITE_HEADER.length).equals(SQLITE_HEADER),
      "synthetic_sqlite_target_required",
    );
    await writeFile(TARGET_PATH, TARGET_CONTENT, {
      encoding: "utf8",
      flag: "w",
    });
  }
  await updateTargetDigest(markerSha256);
  await verifyFixture();
  return { status: "marker_restored" };
}

async function cleanupFixture() {
  if (!(await exists(FIXTURE_ROOT))) return { status: "absent" };
  await verifyFixture();
  invariant(
    (await hashFile(TARGET_PATH)) === expectedManifest().targetSha256,
    "restore_fixture_marker_before_cleanup",
  );
  await unlink(LINK_PATH);
  await unlink(TARGET_PATH);
  await unlink(MANIFEST_PATH);
  await rmdir(STATE_DIRECTORY);
  await rmdir(PROJECT_ROOT);
  await rmdir(OUTSIDE_STATE_DIRECTORY);
  await rmdir(OUTSIDE_PROJECT_ROOT);
  await rmdir(FIXTURE_ROOT);
  return { status: "cleaned" };
}

async function cleanupProbePartial({
  rootCreated,
  projectCreated,
  stateCreated,
  targetCreated,
  linkCreated,
}) {
  if (linkCreated) await unlink(PROBE_LINK_PATH);
  if (targetCreated) await unlink(PROBE_TARGET_PATH);
  if (stateCreated) await rmdir(PROBE_STATE_DIRECTORY);
  if (projectCreated) await rmdir(PROBE_PROJECT_ROOT);
  if (rootCreated) await rmdir(PROBE_ROOT);
}

async function probeSymlinkCapability() {
  await ensureSafeTempRoot({ create: true });
  invariant(!(await exists(PROBE_ROOT)), "probe_root_already_exists_refused");
  let rootCreated = false;
  let projectCreated = false;
  let stateCreated = false;
  let targetCreated = false;
  let linkCreated = false;
  try {
    await mkdir(PROBE_ROOT);
    rootCreated = true;
    await mkdir(PROBE_PROJECT_ROOT);
    projectCreated = true;
    await mkdir(PROBE_STATE_DIRECTORY);
    stateCreated = true;
    await writeFile(PROBE_TARGET_PATH, PROBE_CONTENT, {
      encoding: "utf8",
      flag: "wx",
    });
    targetCreated = true;
    await symlink(PROBE_TARGET_PATH, PROBE_LINK_PATH, "file");
    linkCreated = true;
    invariant(
      (await lstat(PROBE_LINK_PATH)).isSymbolicLink(),
      "probe_did_not_create_file_symlink",
    );
    invariant(
      samePath(await realpath(PROBE_LINK_PATH), PROBE_TARGET_PATH),
      "probe_symlink_target_mismatch",
    );
    await cleanupProbePartial({
      rootCreated,
      projectCreated,
      stateCreated,
      targetCreated,
      linkCreated,
    });
    return { status: "created_and_cleaned" };
  } catch (error) {
    await cleanupProbePartial({
      rootCreated,
      projectCreated,
      stateCreated,
      targetCreated,
      linkCreated,
    }).catch(() => {});
    if (error && typeof error === "object" && "code" in error) {
      return { status: "denied_or_failed", code: error.code };
    }
    throw error;
  }
}

const operation = process.argv[2];
if (
  process.argv.length !== 3 ||
  ![
    "probe",
    "create",
    "verify",
    "record-target",
    "restore-target",
    "cleanup",
  ].includes(operation)
) {
  process.stderr.write(
    "usage: node scripts/mcp-state-symlink-fixture.mjs <probe|create|verify|record-target|restore-target|cleanup>\n",
  );
  process.exitCode = 2;
} else {
  try {
    let result;
    if (operation === "probe") result = await probeSymlinkCapability();
    else if (operation === "create") result = await createFixture();
    else if (operation === "verify") result = await verifyFixture();
    else if (operation === "record-target")
      result = await recordSyntheticDatabaseTarget();
    else if (operation === "restore-target")
      result = await restoreMarkerTarget();
    else result = await cleanupFixture();
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (result.status === "denied_or_failed") process.exitCode = 1;
  } catch (error) {
    const code =
      error && typeof error === "object" && "message" in error
        ? String(error.message).replace(/[^a-zA-Z0-9_-]/gu, "_")
        : "fixture_operation_failed";
    process.stderr.write(`${code}\n`);
    process.exitCode = 1;
  }
}
