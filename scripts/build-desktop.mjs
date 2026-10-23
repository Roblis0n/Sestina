import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdir, readdir, writeFile, readFile, cp } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join, resolve, dirname, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { buildDesktopCompanion } from "./lib/desktop-companion.mjs";
import { buildWindowsExecution } from "./build-windows-execution.mjs";
import { snapshotWindowsPython } from "./lib/windows-python-runtime.mjs";
import { stageWindowsPiRuntime } from "./lib/windows-pi-package.mjs";
const root = resolve(import.meta.dirname, "..");
const app = join(root, "apps/desktop"),
  out = join(app, "dist");
await mkdir(out, { recursive: true });
if ((process.argv[2] ?? process.platform) === "win32" && (process.argv[3] ?? process.arch) === "x64") {
  const source=process.env.SESTINA_PYTHON_BUILD_SOURCE;
  if(!source) throw Error("windows_python_build_source_required");
  execFileSync(process.execPath, [join(root, "scripts/prepare-windows-pi.mjs"), "--ensure"], {
    cwd: root,
    windowsHide: true,
    stdio: "inherit",
  });
  await stageWindowsPiRuntime(
    join(root, "runtimes/pi-windows"),
    join(out, "windows-pi"),
  );
  await buildWindowsExecution(join(out,"windows-execution"));
  await snapshotWindowsPython(source,join(out,"windows-execution/python"));
}
const roomRequire = createRequire(
  join(root, "apps/research-room/package.json"),
);
const { build: viteBuild } = await import(
  pathToFileURL(roomRequire.resolve("vite")).href
);
await viteBuild({
  configFile: join(root, "apps/research-room/vite.config.ts"),
  plugins: [
    {
      name: "desktop-kernel-entry",
      enforce: "pre",
      transformIndexHtml: {
        order: "pre",
        handler: (html) =>
          html.replace("/src/main.tsx", "/src/desktop-main.tsx"),
      },
      resolveId(source, importer) {
        if (
          importer &&
          source.startsWith(".") &&
          resolve(dirname(importer), source) ===
            join(root, "apps/research-room/client/src/api/client.js")
        )
          return join(
            root,
            "apps/research-room/client/src/api/desktop-client.ts",
          );
      },
      async generateBundle() {
        const inputs = [...this.getModuleIds()]
          .map((path) => relative(root, path).replaceAll("\\", "/"))
          .sort();
        if (
          inputs.some((path) =>
            /(?:\/app\/App\.tsx|\/screens\/(?:ProjectShell|StartCenter|BriefSetup)\.tsx|\/api\/client\.ts|\/RecoveryDialog\.tsx)$/.test(
              path,
            ),
          )
        )
          throw Error("legacy_renderer_in_desktop_bundle");
        await writeFile(
          join(out, "renderer-inputs.json"),
          JSON.stringify(inputs, null, 2),
        );
      },
    },
  ],
  build: { outDir: join(out, "client"), emptyOutDir: true },
});
const runtime = await build({
  entryPoints: {
    main: join(app, "src/main.ts"),
    preload: join(app, "src/preload.ts"),
    "trusted-preview-preload": join(app, "src/trusted-preview-preload.ts"),
    "material-parser-worker": join(root, "packages/core/src/material-parser.ts"),
  },
  outdir: out,
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  // Native adapters must use this CommonJS entry's installed module.paths;
  // ESM dynamic import would ignore it and lose unpacked native resources.
  supported: { "dynamic-import": false },
  external: ["electron", "@primno/dpapi", "@napi-rs/keyring", "@napi-rs/canvas"],
  plugins: [
    {
      name: "pdf-node-worker-module-location",
      setup(context) {
        context.onLoad({filter: /pdfjs-dist[\\/]legacy[\\/]build[\\/]pdf\.mjs$/}, async args => ({
          // PDF.js uses createRequire(import.meta.url) for its declared Node
          // dependency. Preserve that public loader's location in this CJS
          // bundle, including Electron's separately shipped native resources.
          contents: (await readFile(args.path,"utf8")).replaceAll("import.meta.url", "(process.getBuiltinModule('node:worker_threads').workerData?.nativeRequireBase ?? __filename)"),
          loader:"js",resolveDir:dirname(args.path),
        }));
      },
    },
    {
      name: "desktop-core-secret-adapter",
      setup(context) {
        context.onLoad({ filter: /provider-secrets\.ts$/ }, async (args) => {
          if (
            resolve(args.path) !==
            join(root, "packages/core/src/provider-secrets.ts")
          )
            return null;
          return {
            contents: (await readFile(args.path, "utf8")).replace(
              "import(SECURE_STORAGE_PACKAGE)",
              'import("@sestina/secrets")',
            ),
            loader: "ts",
            resolveDir: join(root, "packages/core/src"),
          };
        });
      },
    },
  ],
  sourcemap: false,
  metafile: true,
});
await writeFile(join(out, "trusted-preview.html"), await readFile(join(app, "src/trusted-preview.html")));
const parserRequire=createRequire(join(root,"packages/core/package.json"));
await cp(join(dirname(parserRequire.resolve("pdfjs-dist/package.json")),"standard_fonts"),join(out,"standard_fonts"),{recursive:true});
const emittedInputs = [
  ...new Set(
    Object.values(runtime.metafile.outputs).flatMap((output) =>
      Object.entries(output.inputs)
        .filter(([, contribution]) => contribution.bytesInOutput > 0)
        .map(([path]) => path),
    ),
  ),
].sort();
if (
  emittedInputs.some((path) =>
    /packages\/core\/test\//.test(path.replaceAll("\\", "/")),
  )
)
  throw Error("legacy_runtime_or_test_fixture_in_desktop");
if(emittedInputs.some(path=>/node_modules.*(?:pi-agent-core|pi-telemetry|pi-chord|pi-ai.*\/dist\/(?:providers|api|compat|index))/.test(path.replaceAll("\\","/"))))throw Error("unmanaged_agent_dependency_in_desktop");
await mkdir(join(out,"third-party"),{recursive:true});
await cp(join(root,"packages/application/src/agent/vendor/pi-0.87.0/LICENSE"),join(out,"third-party/pi-0.87.0-LICENSE"));
await cp(join(root,"packages/application/node_modules/typebox/license"),join(out,"third-party/typebox-1.3.27-LICENSE"));
await cp(join(dirname(dirname(parserRequire.resolve("docx"))),"LICENSE"),join(out,"third-party/docx-9.7.1-LICENSE"));
const mainOutput=Object.entries(runtime.metafile.outputs).find(([path])=>path.replaceAll("\\","/").endsWith("/main.cjs"))?.[1];
if(!mainOutput)throw Error("desktop_main_output_missing");
const agentInputs=Object.entries(mainOutput.inputs).filter(([path,v])=>v.bytesInOutput>0&&/(?:packages\/application\/src\/agent\/|node_modules.*(?:pi-ai|typebox))/.test(path.replaceAll("\\","/")));
await writeFile(join(out,"agent-runtime-summary.json"),JSON.stringify({piVersion:"0.87.0",typeboxVersion:"1.3.27",mainBytes:mainOutput.bytes,agentBytes:agentInputs.reduce((n,[,v])=>n+v.bytesInOutput,0),agentInputs:Object.fromEntries(agentInputs),transport:"explicit_request_broker",arbitraryCode:"unavailable"},null,2));
const executableCode = await readFile(join(out, "main.cjs"), "utf8");
if (
  /\b(?:var|class)\s+(?:SestinaCore\d*|ResearchRoomService|DeliberationRoomService|ClosedExternalAppPilotService|CorrectionAppealService|ProjectMemoryService)\b/.test(
    executableCode,
  )
)
  throw Error("legacy_active_service_in_desktop");
await writeFile(
  join(out, "runtime-inputs.json"),
  JSON.stringify(emittedInputs, null, 2),
);
const assets = {};
async function scan(relative = "") {
  for (const entry of await readdir(join(out, "client", relative), {
    withFileTypes: true,
  })) {
    const name = relative + entry.name;
    if (entry.isDirectory()) await scan(name + "/");
    else if (entry.isFile() && /\.(html|js|mjs|css|png|woff2)$/.test(name))
      assets["/" + name] = name;
    else throw new Error("Unapproved desktop asset");
  }
}
await scan();
await writeFile(
  join(out, "assets.json"),
  JSON.stringify(assets, null, 2) + "\n",
);
await buildDesktopCompanion(
  root,
  out,
  process.argv[2] ?? process.platform,
  process.argv[3] ?? process.arch,
);
