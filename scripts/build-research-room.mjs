#!/usr/bin/env node
import { build } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildMcp } from "../integrations/mcp/build-lib.mjs";
import { pdfNativeWorkerPlugin, stageNativeDependencies } from "./lib/desktop-companion.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const appRequire = createRequire(resolve(root, "apps/research-room/package.json"));
const { build: buildClient } = await import(pathToFileURL(appRequire.resolve("vite")).href);
const outdir = resolve(root, "apps/research-room/dist");
const coreProviderSecrets = resolve(root, "packages/core/src/provider-secrets.ts");
const productionSecretBackendPlugin = {
  name: "sestina-production-secret-backend",
  setup(buildContext) {
    buildContext.onLoad(
      { filter: /provider-secrets\.ts$/ },
      (args) => {
        if (resolve(args.path) !== coreProviderSecrets) return null;
        return {
          contents: 'export { createSecretBackend } from "@sestina/secrets";\n',
          loader: "ts",
          resolveDir: resolve(root, "packages/core/src"),
        };
      },
    );
  },
};
await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
await buildClient({ configFile: resolve(root, "apps/research-room/vite.config.ts") });
await build({
  entryPoints: {
    main: resolve(root, "apps/research-room/src/main.ts"),
    server: resolve(root, "apps/research-room/src/server.ts"),
  },
  outdir,
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  packages: "bundle",
  plugins: [productionSecretBackendPlugin],
  // Native secure-storage and canvas bindings must stay runtime-loaded. Bundling their
  // JavaScript shims makes esbuild traverse platform-specific `.node` files
  // and either fail the build or produce a non-portable artifact.
  external: ["@napi-rs/keyring", "@napi-rs/keyring/*", "@primno/dpapi", "@primno/dpapi/*", "@napi-rs/canvas", "@napi-rs/canvas/*"],
  sourcemap: false,
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __sestinaCreateRequire } from 'node:module';\nconst require = __sestinaCreateRequire(import.meta.url);" },
});
// The Kernel selects this bounded worker when run from a built entry. Keep its
// native resolver and PDF font assets next to it, just as in the desktop.
await build({
  entryPoints: [resolve(root, "packages/core/src/material-parser.ts")],
  outfile: resolve(outdir, "material-parser-worker.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  supported: { "dynamic-import": false },
  external: ["@napi-rs/canvas", "@napi-rs/canvas/*"],
  plugins: [pdfNativeWorkerPlugin],
  sourcemap: false,
});
const coreRequire = createRequire(resolve(root, "packages/core/package.json"));
await cp(resolve(dirname(coreRequire.resolve("pdfjs-dist/package.json")), "standard_fonts"), resolve(outdir, "standard_fonts"), { recursive: true });
await stageNativeDependencies(root, outdir);
await mkdir(resolve(outdir, "mcp"), { recursive: true });
await buildMcp(resolve(outdir, "mcp"));
