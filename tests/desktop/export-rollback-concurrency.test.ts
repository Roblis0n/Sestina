import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { saveFrozenBytes } from "../../apps/desktop/src/manuscript-export.js";

// Run an independent writer at the last possible boundary, after all preflight
// checks. The publish operation itself and every write still use the real OS.
const race = vi.hoisted(() => ({
  target: "",
  before: undefined as (() => void) | undefined,
  after: undefined as (() => void) | undefined,
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...fs,
    rename: async (...args: Parameters<typeof fs.rename>) => {
      if (args[1] === race.target) race.before?.();
      await fs.rename(...args);
      if (args[1] === race.target) race.after?.();
    },
    link: async (...args: Parameters<typeof fs.link>) => {
      if (args[1] === race.target) race.before?.();
      await fs.link(...args);
      if (args[1] === race.target) race.after?.();
    },
  };
});

function writeFromOtherProcess(mode: "create" | "edit" | "replace") {
  execFileSync(process.execPath, ["-e", `
    const fs = require("node:fs"), path = process.argv[1], mode = process.argv[2];
    if (mode === "replace") fs.unlinkSync(path);
    fs.writeFileSync(path, "draft-v2", {flag: mode === "edit" ? "r+" : "wx"});
  `, race.target, mode], { windowsHide: true, timeout: 10000 });
}

it.each(["create", "edit", "replace"] as const)(
  "never replaces a file another process can %s immediately before publication",
  async (mode) => {
    const dir = await mkdtemp(join(tmpdir(), "sestina-late-write-"));
    race.target = join(dir, "review.docx");
    try {
      if (mode !== "create") await writeFile(race.target, "draft-v1");
      race.before = () => {
        race.before = undefined;
        writeFromOtherProcess(mode);
      };
      const save = saveFrozenBytes(race.target, Buffer.from("exported"), () => undefined, bytes => bytes.length);
      await expect(save).rejects.toThrow("destination_exists");
      expect(race.before).toBeUndefined();
      expect(await readFile(race.target, "utf8")).toBe("draft-v2");
      expect(await readdir(dir)).toEqual(["review.docx"]);
    } finally {
      race.before = undefined;
      await rm(dir, { recursive: true, force: true });
    }
  },
);

it.each(["edit", "replace"] as const)(
  "preserves a second process's %s after publication even if read-back fails",
  async (mode) => {
    const dir = await mkdtemp(join(tmpdir(), "sestina-post-write-"));
    race.target = join(dir, "review.docx");
    try {
      race.after = () => {
        race.after = undefined;
        writeFromOtherProcess(mode);
      };
      await expect(saveFrozenBytes(race.target, Buffer.from("exported"), () => undefined, bytes => {
        if (Buffer.from(bytes).toString() !== "exported") throw Error("readback_failed");
        return bytes.length;
      })).rejects.toThrow("readback_failed");
      expect(race.after).toBeUndefined();
      expect(await readFile(race.target, "utf8")).toBe("draft-v2");
      expect(await readdir(dir)).toEqual(["review.docx"]);
    } finally {
      race.after = undefined;
      await rm(dir, { recursive: true, force: true });
    }
  },
);
