// Explicit, no-model local installation probe. Kept outside the deterministic
// test suite because installed applications are an environment fact, not a fixture.
import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const directory = resolve(".tmp/agent-cycle");
await mkdir(directory, { recursive: true });
const entry = resolve(directory, "host-probe-runtime.mjs");
await build({
  stdin: {
    contents: `export { discoverHostPaths, probeHost, OwnedHostConnection, releaseHostProbe } from '@sestina/application';`,
    resolveDir: resolve("packages/application"),
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: entry,
  external: ["@primno/dpapi", "@napi-rs/keyring"],
  logLevel: "silent",
});
const { discoverHostPaths, probeHost, OwnedHostConnection, releaseHostProbe } =
  await import(pathToFileURL(entry).href);
const found = await discoverHostPaths(), results = [];
for (const product of ["codex-cli", "pi-cli", "antigravity"]) {
  const executable = found[product];
  if (!executable) {
    results.push({ product, installation: "not_found_on_path", modelValidation: "not_run" });
    continue;
  }
  const probe = await probeHost(product, executable);
  const connection = product !== "antigravity"
    ? new OwnedHostConnection(probe.installation, probe.root) : null;
  try {
    const handshake = await connection?.connect();
    if (!probe.profile.version) throw Error("host_version_missing");
    results.push({
      product, version: probe.profile.version, helpVerified: probe.helpVerified,
      handshake, modelValidation: "not_run",
    });
  } finally {
    connection?.disconnect();
    if (!connection) await releaseHostProbe(probe.root);
  }
}
await writeFile(resolve(directory, "host-local.json"), JSON.stringify(results, null, 2));
process.stdout.write(JSON.stringify(results, null, 2) + "\n");
