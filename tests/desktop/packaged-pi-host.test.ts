import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { packagedHostPaths } from "../../apps/desktop/src/packaged-host-paths.js";
import { HostRegistry } from "../../packages/application/src/agent/hosts/registry.js";
import { stageWindowsPiRuntime } from "../../scripts/lib/windows-pi-package.mjs";
import { windowsPiExtraResources } from "../../scripts/lib/windows-pi-resources.mjs";
import { pathToFileURL } from "node:url";
import { projectSchemaCeiling } from "../../scripts/lib/desktop-distribution.mjs";

describe("installed Windows Pi discovery", () => {
  it("packages the ceiling declared by the storage migration authority", async () => {
    const source = await readFile(
      "packages/storage/src/agent-schema.ts",
      "utf8",
    );
    const requireCore = createRequire(resolve("packages/core/package.json"));
    const { AGENT_SCHEMA_VERSION } = await import(
      pathToFileURL(requireCore.resolve("@sestina/storage")).href
    );
    expect(projectSchemaCeiling(source)).toBe(AGENT_SCHEMA_VERSION);
    expect(
      projectSchemaCeiling("export const AGENT_SCHEMA_VERSION = 33;\n"),
    ).toBe(33);
  });

  it("points Local Preview at its fixed project-bundled Pi entry", () => {
    const resources = "C:/Program Files/Sestina/resources";
    expect(packagedHostPaths(resources, "win32", "x64")).toEqual({
      "pi-cli": join(
        resources,
        "native",
        "windows-pi",
        "node_modules",
        "@earendil-works",
        "pi-coding-agent",
        "dist",
        "bundle",
        "cli.js",
      ),
    });
  });

  it("does not advertise the Windows runtime on unsupported targets", () => {
    expect(packagedHostPaths("/opt/sestina/resources", "linux", "x64")).toEqual({});
    expect(packagedHostPaths("C:/Sestina/resources", "win32", "arm64")).toEqual({});
  });

  it("makes an explicitly bundled entry discoverable before any user path is selected", () => {
    const path = "C:/Program Files/Sestina/resources/native/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js";
    const registry = new HostRegistry(undefined, { "pi-cli": path });
    expect(registry.list().find((host) => host.product === "pi-cli")).toMatchObject({
      installation: "found",
      executable: path,
      executionState: "isolation_unavailable",
    });
  });

  it("keeps bundled Pi as the default when a global Pi command is on PATH", async () => {
    const directory = await mkdtemp(join(tmpdir(), "sestina-pi-path-"));
    const priorPath = process.env.PATH;
    const bundled = "C:/Program Files/Sestina/resources/native/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js";
    try {
      await writeFile(join(directory, "pi.cmd"), "@echo off\r\nexit /b 0\r\n");
      process.env.PATH = directory;
      const registry = new HostRegistry(undefined, { "pi-cli": bundled });
      await registry.discover();
      expect(registry.list().find((host) => host.product === "pi-cli")).toMatchObject({
        installation: "found",
        executable: bundled,
      });
    } finally {
      if (priorPath === undefined) delete process.env.PATH;
      else process.env.PATH = priorPath;
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects runtime staging targets outside the two generated project areas before touching them", async () => {
    const root = resolve(import.meta.dirname, "../..");
    const source = join(root, "runtimes/pi-windows");
    await expect(stageWindowsPiRuntime(source, root)).rejects.toThrow(
      "windows_pi_runtime_destination_rejected",
    );
    await expect(
      stageWindowsPiRuntime(source, join(source, "nested-target")),
    ).rejects.toThrow("windows_pi_runtime_destination_rejected");
    await expect(readFile(join(source, "runtime-identity.json"), "utf8")).resolves.toContain(
      '"piVersion": "1.12.0"',
    );
  });

  it.skipIf(process.platform !== "win32")(
    "rejects a reparse-point parent under the temporary staging area",
    async () => {
      const root = resolve(import.meta.dirname, "../..");
      const source = join(root, "runtimes/pi-windows");
      const temporaryRoot = join(root, ".tmp");
      await mkdir(temporaryRoot, { recursive: true });
      const area = await mkdtemp(join(temporaryRoot, "pi-stage-reparse-"));
      try {
        const junction = join(area, "project-junction");
        await symlink(root, junction, "junction");
        await expect(
          stageWindowsPiRuntime(source, join(junction, "runtime")),
        ).rejects.toThrow("windows_pi_runtime_destination_rejected");
      } finally {
        await rm(area, { recursive: true, force: true });
      }
    },
  );

  it("copies manifest-listed Pi files through electron-builder's actual extraResources filter", async () => {
    const area = await mkdtemp(join(tmpdir(), "sestina-pi-extra-resources-"));
    const runtimeRoot = join(area, "dist", "windows-pi");
    const resourcesPath = join(area, "win-unpacked", "resources");
    const chunk = "node_modules/@earendil-works/pi-coding-agent/dist/bundle/chunks/anthropic-messages.js";
    const paths = [
      "node.exe",
      "package-lock.json",
      "runtime-identity.json",
      "PI-LICENSE",
      "NODE-LICENSE",
      "THIRD-PARTY-LICENSES.md",
      "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js",
      chunk,
    ];
    try {
      const files: { path: string; size: number; sha256: string }[] = [];
      for (const path of paths) {
        const bytes = Buffer.from(`fixed-pi-runtime:${path}\n`, "utf8");
        await mkdir(join(runtimeRoot, ...path.split("/").slice(0, -1)), { recursive: true });
        await writeFile(join(runtimeRoot, ...path.split("/")), bytes);
        files.push({ path, size: bytes.length, sha256: "a".repeat(64) });
      }
      const runtimeManifest = {
        files,
      };
      await writeFile(join(runtimeRoot, "runtime-manifest.json"), `${JSON.stringify(runtimeManifest)}\n`);
      const desktopRequire = createRequire(resolve(import.meta.dirname, "../../apps/desktop/package.json"));
      const builderRequire = createRequire(desktopRequire.resolve("electron-builder"));
      const builderMatcherModule = builderRequire(
        builderRequire.resolve("app-builder-lib/out/fileMatcher.js"),
      ) as {
        copyFiles(matchers: unknown[] | null, transformer: null): Promise<void>;
        getFileMatchers(
          config: { extraResources: { from: string; to: string }[] },
          name: "extraResources",
          defaultDestination: string,
          options: {
            macroExpander: (value: string) => string;
            customBuildOptions: Record<string, never>;
            defaultSrc: string;
            globalOutDir: string;
          },
        ): unknown[] | null;
      };
      const extraResources = windowsPiExtraResources(runtimeRoot, runtimeManifest);
      const matchers = builderMatcherModule.getFileMatchers(
        { extraResources },
        "extraResources",
        resourcesPath,
        {
          macroExpander: (value: string) => value,
          customBuildOptions: {},
          defaultSrc: area,
          globalOutDir: join(area, ".builder-out"),
        },
      );
      await builderMatcherModule.copyFiles(matchers, null);
      for (const path of [...paths, "runtime-manifest.json"])
        await expect(
          readFile(join(resourcesPath, "native", "windows-pi", ...path.split("/"))),
        ).resolves.toEqual(await readFile(join(runtimeRoot, ...path.split("/"))));
    } finally {
      await rm(area, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== "win32" || process.arch !== "x64")(
    "stages the pinned Pi runtime closure with its identity and licenses",
    async () => {
      const root = resolve(import.meta.dirname, "../..");
      const runtimeRoot = join(root, "runtimes/pi-windows");
      const temporaryRoot = join(root, ".tmp");
      await mkdir(temporaryRoot, { recursive: true });
      const destination = await mkdtemp(join(temporaryRoot, "sestina-pi-package-"));
      try {
        const manifest = await stageWindowsPiRuntime(
          runtimeRoot,
          destination,
        );
        expect(manifest.patches.map(patch => patch.id)).toContain("sestina-minimatch-11.0.28");
        const modulePath = "node_modules/@earendil-works/pi-coding-agent/dist/bundle/chunks/chunk-I52WLI6L.js";
        const code = await readFile(join(destination, modulePath), "utf8");
        expect(code).toContain("sestina-minimatch-11.0.28");
        expect(code).not.toContain("this.#mergeKeys()");
        const notices = await readFile(join(destination, "THIRD-PARTY-LICENSES.md"), "utf8");
        expect(notices).toContain("minimatch@11.0.28");
        expect(notices).toContain("@isaacs/nonrecursive-glob-match@1.1.14");
        const jitiRoot = join(
          root,
          "runtimes/pi-windows/node_modules/@earendil-works/pi-coding-agent/node_modules/jiti",
        );
        const jitiModules: string[] = [];
        const collectJitiModules = async (directory: string): Promise<void> => {
          for (const entry of await readdir(directory, { withFileTypes: true })) {
            const path = join(directory, entry.name);
            if (entry.isDirectory()) await collectJitiModules(path);
            else if (entry.isFile() && /\.(?:cjs|mjs)$/u.test(entry.name))
              jitiModules.push(relative(runtimeRoot, path).replaceAll("\\", "/"));
          }
        };
        await collectJitiModules(jitiRoot);
        const stagedPaths = new Set(manifest.files.map((file) => file.path));
        expect(jitiModules).toHaveLength(9);
        expect([...stagedPaths]).toEqual(expect.arrayContaining(jitiModules));
        for (const path of jitiModules) {
          const staged = await readFile(join(destination, ...path.split("/")));
          const original = await readFile(join(runtimeRoot, ...path.split("/")));
          expect(staged.equals(original), path).toBe(true);
        }
        expect(manifest).toMatchObject({
          schemaVersion: "1.0.0",
          piVersion: "1.12.0",
          nodeVersion: "24.13.0",
        });
        expect(manifest.files.map((file) => file.path)).toEqual(
          expect.arrayContaining([
            "node.exe",
            "package-lock.json",
            "runtime-identity.json",
            "PI-LICENSE",
            "NODE-LICENSE",
            "THIRD-PARTY-LICENSES.md",
            "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js",
          ]),
        );
        expect(
          manifest.files.some((file) =>
            file.path.includes("@esbuild/linux-x64"),
          ),
        ).toBe(false);
        expect(
          (await stat(join(destination, "node.exe"))).size,
        ).toBeGreaterThan(80 * 1024 * 1024);
        expect(manifest.files.every((file) => file.sha256.length === 64)).toBe(
          true,
        );
      } finally {
        await rm(destination, { recursive: true, force: true });
      }
    },
  );
});
