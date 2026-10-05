import { it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

it("the public platform entry targets Electron and keeps the legacy loopback gate separate", () => {
  const result = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "scripts/run-public-platform-gates.mjs",
        process.platform,
        process.arch,
        "--describe",
      ],
      { encoding: "utf8", windowsHide: true },
    ),
  );
  expect(result).toMatchObject({
    product: "electron-research-room",
    entry: "scripts/run-desktop-platform.mjs",
    legacyEntry: "scripts/run-legacy-loopback-platform-gates.mjs",
  });
  expect(readFileSync(result.legacyEntry, "utf8")).toContain(
    '"scripts/run-fresh-install.mjs"',
  );
});
