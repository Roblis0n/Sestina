import { join } from "node:path";

/** Build the Windows Pi extraResources mappings consumed by electron-builder. */
export function windowsPiExtraResources(runtimeRoot, runtimeManifest) {
  if (!runtimeManifest || !Array.isArray(runtimeManifest.files))
    throw Error("windows_pi_runtime_manifest_invalid");
  const paths = new Set();
  for (const file of runtimeManifest.files) {
    const path = file?.path;
    const parts = typeof path === "string" ? path.split("/") : [];
    if (!parts.length || parts.some((part) => !part || part === "." || part === "..") ||
        path.startsWith("/") || path.includes("\\") || path.includes(":") ||
        path === "runtime-manifest.json" || paths.has(path))
      throw Error("windows_pi_runtime_manifest_invalid");
    paths.add(path);
  }
  paths.add("runtime-manifest.json");
  for (const required of [
    "node.exe",
    "package-lock.json",
    "runtime-identity.json",
    "PI-LICENSE",
    "NODE-LICENSE",
    "THIRD-PARTY-LICENSES.md",
    "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js",
  ])
    if (!paths.has(required)) throw Error("windows_pi_runtime_manifest_invalid");

  // electron-builder excludes a source directory named node_modules at the
  // root of every extraResources matcher. Map each pinned file directly so
  // every manifest entry reaches the installer without weakening its filter.
  return [...paths].sort((a, b) => a.localeCompare(b)).map((path) => ({
    from: join(runtimeRoot, ...path.split("/")),
    to: join("native", "windows-pi", ...path.split("/")),
  }));
}
