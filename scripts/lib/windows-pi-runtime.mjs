import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Pi 1.12.0 / 145f6b3a1f9239e82e587ad60a17290227ae1b55, MIT.
// packages/coding-agent/src/core/settings-manager.ts, FileSettingsStorage.
// LPAC makes the snapshot immutable. Read-only settings need no mutable lock;
// every attempted persistent write remains an explicit error. The upstream
// protocol, agent loop, providers and event serializers are unchanged.
export async function patchWindowsPi(directory) {
  const file = join(directory, "node_modules/@earendil-works/pi-coding-agent/dist/bundle/chunks/chunk-I52WLI6L.js");
  const originalSha256 = "b09a8ea00185618da5f1327528d330c9db9a18f73eb6dcbb15d94bf26f8cbbcb";
  const before = 'withLock(scope,fn){let path11=scope==="global"?this.globalSettingsPath:this.projectSettingsPath,dir=dirname(path11),release2;';
  const after = before + 'if(process.env.SESTINA_PI_READONLY_SETTINGS==="1"){let current=existsSync(path11)?readFileSync(path11,"utf-8"):void 0;let next=fn(current);if(next!==void 0)throw new Error("sestina_settings_readonly");return;}';
  const source = await readFile(file, "utf8"), hash = value => createHash("sha256").update(value).digest("hex");
  if (source.includes(after)) {
    const original = source.replace(after, before);
    if (hash(original) !== originalSha256) throw Error("pi_patch_source_changed");
  } else {
    if (hash(source) !== originalSha256 || source.split(before).length !== 2) throw Error("pi_patch_source_changed");
    await writeFile(file, source.replace(before, after));
  }
  return { id: "sestina-readonly-settings-1", source: "Pi 1.12.0 FileSettingsStorage", originalSha256,
    sha256: hash(await readFile(file)) };
}

// Pi 1.12 tries to acquire a writable lock even to read an absent trust store.
// In the immutable LPAC profile preserve its empty-store decision. Existing trust
// records still use the original validation, and no write or grant is added.
export async function patchWindowsPiTrust(directory) {
  const file = join(directory, "node_modules/@earendil-works/pi-coding-agent/dist/bundle/chunks/chunk-CFLQIQSB.js");
  const originalSha256 = "e10bfdd3dc41b90f5369f088e6d54bf682b7bcf076b1b9046e48be10e343d8fe";
  const before = 'getEntry(cwd){return withTrustFileLock(this.trustPath,()=>{let data=readTrustFile(this.trustPath);';
  const after = 'getEntry(cwd){if(process.env.SESTINA_PI_READONLY_SETTINGS==="1"&&!existsSync2(this.trustPath))return findNearestTrustEntry({},cwd);return withTrustFileLock(this.trustPath,()=>{let data=readTrustFile(this.trustPath);';
  const source = await readFile(file, "utf8"), hash = value => createHash("sha256").update(value).digest("hex");
  if (source.includes(after)) {
    const original = source.replace(after, before);
    if (hash(original) !== originalSha256) throw Error("pi_patch_source_changed");
  } else {
    if (hash(source) !== originalSha256 || source.split(before).length !== 2) throw Error("pi_patch_source_changed");
    await writeFile(file, source.replace(before, after));
  }
  return { id: "sestina-absent-trust-1", source: "Pi 1.12.0 ProjectTrustStore", originalSha256,
    sha256: hash(await readFile(file)) };
}

// Pi publishes a prebundled matcher. The npm override alone cannot change that
// code. Rebuild both public matcher exports from the locked dependency closure
// and replace the exact upstream implementation before the runtime is staged.
export async function patchWindowsPiMatcher(directory) {
  const { build } = await import("esbuild");
  const file = join(directory, "node_modules/@earendil-works/pi-coding-agent/dist/bundle/chunks/chunk-I52WLI6L.js");
  const originalSha256 = "1ba22e1812e06a02c65340cd261e059d414b2dbbf8f7d9ee6b2e4985f8bf7b90";
  const source = await readFile(file, "utf8");
  const hash = value => createHash("sha256").update(value).digest("hex");
  if (hash(source) !== originalSha256) throw Error("pi_matcher_input_changed");
  const start = source.indexOf("var DEFAULT_BRACE_EXPAND_MAX=");
  const end = source.indexOf("var DEFAULT_THINKING_LEVEL=", start);
  if (start < 0 || end <= start || !source.slice(start, end).endsWith("minimatch.unescape=unescape;"))
    throw Error("pi_matcher_boundary_changed");
  const metadata = JSON.parse(await readFile(join(directory, "node_modules/minimatch/package.json"), "utf8"));
  if (metadata.name !== "minimatch" || metadata.version !== "11.0.28")
    throw Error("pi_matcher_version_changed");
  const result = await build({
    stdin: { contents: 'export { minimatch, Minimatch } from "minimatch";', resolveDir: directory },
    absWorkingDir: directory, platform: "node", target: "node24", format: "iife",
    bundle: true, globalName: "__sestinaMatch", minify: true, write: false, metafile: true,
  });
  const names = Object.keys(result.metafile.inputs);
  if (!names.some(n => n.startsWith("node_modules/minimatch/")) ||
      names.some(n => n !== "<stdin>" && !n.startsWith("node_modules/")))
    throw Error("pi_matcher_input_outside_runtime");
  const id = "sestina-minimatch-11.0.28";
  const replacement = "/* " + id + " */\n" + result.outputFiles[0].text +
    "\nvar {minimatch,Minimatch}=__sestinaMatch;\n";
  const bytes = source.slice(0, start) + replacement + source.slice(end);
  const sha256 = hash(bytes);
  if (sha256 !== "c02ffa184c846241b8585f318aa8718d3900613426f8c54b64859891738aa44b") throw Error("pi_matcher_output_changed");
  await writeFile(file, bytes);
  return { id, source: "Pi 1.12.0 bundled minimatch", originalSha256, sha256 };
}
