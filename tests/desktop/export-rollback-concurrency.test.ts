import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { saveFrozenBytes } from "../../apps/desktop/src/manuscript-export.js";

// Schedule a real second process exactly at the filesystem boundary. Every
// filesystem operation still goes to the OS and all errors propagate.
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
      if (args.includes(race.target)) race.before?.();
      await fs.rename(...args);
      if (args[0] === race.target) race.after?.();
    },
    unlink: async (...args: Parameters<typeof fs.unlink>) => {
      if (args[0] === race.target) race.before?.();
      await fs.unlink(...args);
    },
  };
});

function writeFromOtherProcess(text: string, replace: boolean) {
  execFileSync(
    process.execPath,
    [
      "-e",
      `const fs=require('node:fs');
     if (process.argv[3] === 'replace') fs.unlinkSync(process.argv[1]);
     fs.writeFileSync(process.argv[1], process.argv[2], {flag:'wx'});`,
      race.target,
      text,
      replace ? "replace" : "create",
    ],
    { windowsHide: true, timeout: 10000 },
  );
}

it.each([false, true])(
  "does not lose a replacement made between the rollback check and the filesystem operation, prior file %s",
  async (prior) => {
    const directory = await mkdtemp(join(tmpdir(), "sestina-late-write-"));
    race.target = join(directory, "review.docx");
    try {
      if (prior) await writeFile(race.target, "original");
      let checks = 0;
      const result = saveFrozenBytes(
        race.target,
        Buffer.from("export"),
        () => undefined,
        (bytes) => {
          if (++checks === 2) {
            race.before = () => {
              race.before = undefined;
              writeFromOtherProcess("late writer", true);
            };
            throw Error("readback_failed");
          }
          return bytes.length;
        },
      );
      await expect(result).rejects.toThrow(
        prior ? "export_backup_retained" : "export_target_replaced",
      );
      expect(race.before).toBeUndefined();
      expect(await readFile(race.target, "utf8")).toBe("late writer");
      const backups = (await readdir(directory)).filter((n) =>
        n.endsWith(".backup"),
      );
      expect(backups).toHaveLength(prior ? 1 : 0);
      if (prior && backups[0])
        expect(await readFile(join(directory, backups[0]), "utf8")).toBe(
          "original",
        );
    } finally {
      race.before = undefined;
      await rm(directory, { recursive: true, force: true });
    }
  },
);

it.each([false, true])(
  "never overwrites a new writer during restoration, changed displaced file %s",
  async (changed) => {
    const directory = await mkdtemp(
      join(tmpdir(), "sestina-restore-contention-"),
    );
    race.target = join(directory, "review.docx");
    try {
      await writeFile(race.target, "original");
      let checks = 0;
      await expect(
        saveFrozenBytes(
          race.target,
          Buffer.from("export"),
          () => undefined,
          (bytes) => {
            if (++checks === 2) {
              if (changed)
                race.before = () => {
                  race.before = undefined;
                  writeFromOtherProcess("first writer", true);
                };
              race.after = () => {
                race.after = undefined;
                writeFromOtherProcess("latest writer", false);
              };
              throw Error("readback_failed");
            }
            return bytes.length;
          },
        ),
      ).rejects.toThrow(
        changed ? "export_recovery_retained" : "export_backup_retained",
      );
      expect(race.after).toBeUndefined();
      expect(await readFile(race.target, "utf8")).toBe("latest writer");
      const names = await readdir(directory);
      const backups = names.filter((n) => n.endsWith(".backup"));
      expect(backups).toHaveLength(1);
      if (backups[0])
        expect(await readFile(join(directory, backups[0]), "utf8")).toBe(
          "original",
        );
      const captured = names.filter((n) => n.endsWith(".recovery"));
      expect(captured).toHaveLength(changed ? 1 : 0);
      if (changed && captured[0])
        expect(await readFile(join(directory, captured[0]), "utf8")).toBe(
          "first writer",
        );
    } finally {
      race.before = undefined;
      race.after = undefined;
      await rm(directory, { recursive: true, force: true });
    }
  },
);
