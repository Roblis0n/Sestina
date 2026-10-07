import { join } from "node:path";

export type PackagedHostPaths = Partial<Record<"pi-cli", string>>;

/** Fixed native resource layout for the Windows x64 Local Preview package. */
export function packagedHostPaths(
  resourcesPath: string,
  platform: string,
  arch: string,
): PackagedHostPaths {
  if (platform !== "win32" || arch !== "x64") return {};
  return {
    "pi-cli": join(
      resourcesPath,
      "native",
      "windows-pi",
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
      "dist",
      "bundle",
      "cli.js",
    ),
  };
}
