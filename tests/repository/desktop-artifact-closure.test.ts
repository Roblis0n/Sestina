import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";
import { projectSchemaCeiling } from "../../scripts/lib/desktop-distribution.mjs";

const root = resolve(".");
const desktopRequire = createRequire(join(root, "apps/desktop/package.json"));
const builderRequire = createRequire(
  desktopRequire.resolve("electron-builder"),
);
const appBuilderRequire = createRequire(
  builderRequire.resolve("app-builder-lib"),
);
const asar = appBuilderRequire("@electron/asar") as {
  createPackage(source: string, destination: string): Promise<void>;
};
const sha = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: root, stdio: "pipe" });
const currentProjectSchema = projectSchemaCeiling(
  git("show", "HEAD:packages/storage/src/agent-schema.ts").toString("utf8"),
);
const newResources = [
  "dist/agent-runtime-summary.json",
  "dist/material-parser-worker.cjs",
  "dist/trusted-preview-preload.cjs",
  "dist/trusted-preview.html",
  "dist/third-party/pi-0.87.0-LICENSE",
  "dist/third-party/typebox-1.3.27-LICENSE",
  "dist/third-party/docx-9.7.1-LICENSE",
  "dist/companion/skills/sestina-research-integrity/scripts/candidate.mjs",
  ...[
    "LICENSE_FOXIT",
    "LICENSE_LIBERATION",
    "FoxitDingbats.pfb",
    "FoxitFixed.pfb",
    "FoxitFixedBold.pfb",
    "FoxitFixedBoldItalic.pfb",
    "FoxitFixedItalic.pfb",
    "FoxitSerif.pfb",
    "FoxitSerifBold.pfb",
    "FoxitSerifBoldItalic.pfb",
    "FoxitSerifItalic.pfb",
    "FoxitSymbol.pfb",
    "LiberationSans-Bold.ttf",
    "LiberationSans-BoldItalic.ttf",
    "LiberationSans-Italic.ttf",
    "LiberationSans-Regular.ttf",
  ].map((name) => `dist/standard_fonts/${name}`),
  ...[
    "LICENSE",
    "package.json",
    "index.js",
    "js-binding.js",
    "load-image.js",
    "geometry.js",
    "node-canvas.js",
  ].map((name) => `dist/node_modules/@napi-rs/canvas/${name}`),
  "dist/node_modules/@napi-rs/canvas-linux-x64-gnu/package.json",
  "dist/node_modules/@napi-rs/canvas-linux-x64-gnu/skia.linux-x64-gnu.node",
];

// These are deliberately synthetic archive bytes, never platform/runtime acceptance.
async function fixture(
  options: {
    additions?: string[];
    tamperFeatureDigest?: boolean;
    unlisted?: string;
    maximumProjectSchema?: number;
  } = {},
) {
  const area = await mkdtemp(join(tmpdir(), "sestina-artifact-contract-"));
  const sourceCommit = git("rev-parse", "HEAD").toString().trim();
  const binary = Buffer.alloc(64);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]).copy(binary);
  binary.writeUInt16LE(62, 18);
  const identity = {
    sourceCommit,
    sourceTree: git("rev-parse", "HEAD^{tree}").toString().trim(),
    lockSha256: sha(git("show", `${sourceCommit}:pnpm-lock.yaml`)),
    migrationSourceSha256: sha(
      git("show", `${sourceCommit}:packages/storage/src/kernel-schema.ts`),
    ),
    featureMigrationSourceSha256: options.tamperFeatureDigest
      ? "0".repeat(64)
      : sha(
          git("show", `${sourceCommit}:packages/storage/src/agent-schema.ts`),
        ),
    logoSha256: sha(
      git(
        "show",
        `${sourceCommit}:apps/research-room/client/public/sestina-logo.png`,
      ),
    ),
    schema: 25,
    minimumReadableKernelSchema: 25,
    maximumProjectSchema: options.maximumProjectSchema ?? currentProjectSchema,
    platform: "linux",
    arch: "x64",
    version: "0.3.0-synthetic",
    channel: "internal_candidate",
    signed: false,
    update: { roots: {} },
    executableName: "sestina",
  };
  const files = new Map<string, Buffer>([
    ["dist/identity.json", Buffer.from(JSON.stringify(identity))],
    [
      "package.json",
      Buffer.from(JSON.stringify({ version: identity.version })),
    ],
    [
      "dist/client/sestina-logo.png",
      git(
        "show",
        `${sourceCommit}:apps/research-room/client/public/sestina-logo.png`,
      ),
    ],
    ["dist/companion/node", binary],
    [
      "dist/companion/runtime-identity.json",
      Buffer.from(
        JSON.stringify({
          platform: "linux",
          arch: "x64",
          version: "24.13.0",
          sha256: sha(binary),
        }),
      ),
    ],
  ]);
  for (const path of options.additions ?? [])
    files.set(path, Buffer.from("Synthetic artifact contract fixture\n"));
  const installed = join(area, "installed"),
    resources = join(installed, "resources"),
    stage = join(area, "asar-input");
  await mkdir(join(resources, "native/node_modules"), { recursive: true });
  await mkdir(stage, { recursive: true });
  await writeFile(join(installed, "sestina"), binary);
  for (const [path, bytes] of files) {
    const target = path.startsWith("dist/companion/")
      ? join(resources, path.slice(5))
      : path.startsWith("dist/node_modules/")
        ? join(resources, "native", path.slice(5))
        : join(stage, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  if (options.unlisted) {
    const target = join(stage, options.unlisted);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, "Synthetic unlisted content\n");
  }
  await asar.createPackage(stage, join(resources, "app.asar"));
  const manifest = join(area, "manifest.json");
  await writeFile(
    manifest,
    JSON.stringify({
      ...identity,
      files: [...files].map(([path, bytes]) => ({
        path,
        size: bytes.length,
        sha256: sha(bytes),
      })),
    }),
  );
  const result = spawnSync(
    process.execPath,
    [
      join(root, "scripts/verify-desktop-artifact.mjs"),
      installed,
      manifest,
      sourceCommit,
    ],
    { encoding: "utf8", cwd: root },
  );
  await rm(area, { recursive: true, force: true });
  return result;
}

it("verifies the exact current worker, preview, helper, font, license and native canvas entries", async () => {
  const result = await fixture({ additions: newResources });
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('"passed":true');
});
it("attests the feature migration digest against the declared committed source", async () => {
  const result = await fixture({ tamperFeatureDigest: true });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain(
    "desktop_source_content_mismatch:featureMigrationSourceSha256",
  );
});
it.each([currentProjectSchema - 1, currentProjectSchema + 1])("rejects an incorrect current project ceiling %s", async (maximumProjectSchema) => {
  const result = await fixture({ maximumProjectSchema });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("desktop_schema_identity_invalid");
});
it.each([
  "dist/tests/injected.test.js",
  "dist/reference/private-notes.md",
  "dist/credentials.json",
  "dist/standard_fonts/secret.txt",
  "dist/node_modules/@napi-rs/canvas/auth.json",
  "dist/companion/skills/sestina-research-integrity/scripts/extra.mjs",
])("rejects listed but unapproved content %s", async (path) => {
  const result = await fixture({ additions: [path] });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("desktop_unapproved_content");
});
it("rejects extra archive entries even when omitted from the manifest", async () => {
  const result = await fixture({ unlisted: "dist/private.json" });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("desktop_unlisted_content");
});
it("retains bounded approved resource names instead of trusting dist or native directories wholesale", async () => {
  const code = await readFile(
    join(root, "scripts/verify-desktop-artifact.mjs"),
    "utf8",
  );
  expect(code).toContain("desktop_unapproved_content");
  expect(code).toContain("desktop_content_mismatch");
  expect(code).toContain("desktop_resource_symlink");
});

it("statically requires an explicit never-publish build policy and no publisher configuration", async () => {
  const source = await readFile(join(root, "scripts/package-desktop.mjs"), "utf8");
  const localOnly = (text: string) =>
    /const artifacts = await build\(\{\s*targets,\s*publish:\s*"never",/.test(text)
    && /\bpublish:\s*null,/.test(text);
  expect(localOnly(source)).toBe(true);
  expect(localOnly(source.replace('publish: "never",', ""))).toBe(false);
  expect(localOnly(source.replace("publish: null,", 'publish: { provider: "github" },'))).toBe(false);
});
