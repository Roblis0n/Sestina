import { it, expect, vi } from "vitest";
import {
  mkdtemp,
  mkdir,
  symlink,
  rm,
  readdir,
  writeFile,
  readFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DesktopPreferenceStore,
  parseDesktopPreferences,
} from "../../apps/desktop/src/preferences.js";
import { LegacySettingsMigration } from "../../apps/desktop/src/legacy-settings.js";
import type { SecretBackend } from "@sestina/secrets";

const fsHooks = vi.hoisted(() => ({
  failPath: "",
  error: undefined as NodeJS.ErrnoException | undefined,
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    lstat: (path: Parameters<typeof actual.lstat>[0], ...args: []) => {
      if (String(path) === fsHooks.failPath && fsHooks.error)
        return Promise.reject(fsHooks.error);
      return actual.lstat(path, ...args);
    },
  };
});

it("refuses coerced preference types, including legacy language", async () => {
  const valid = {
    format: "1.0.0",
    language: "en",
    appearance: {
      version: 1,
      theme: "dark",
      reducedMotion: "off",
      reducedTransparency: false,
    },
    recentProjects: [],
  };
  for (const invalid of [
    { ...valid, language: ["en"] },
    { ...valid, appearance: { ...valid.appearance, theme: ["dark"] } },
    { ...valid, appearance: { ...valid.appearance, reducedMotion: ["off"] } },
  ])
    expect(() => parseDesktopPreferences(invalid)).toThrow(
      "preferences_invalid",
    );
  const parent = join(process.cwd(), ".tmp", "restart3");
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, "prefs-types-"));
  try {
    await writeFile(
      join(root, "preferences.json"),
      JSON.stringify({ language: ["en"] }),
    );
    await expect(new DesktopPreferenceStore(root).read()).rejects.toThrow(
      "preferences_invalid",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("uses a theme fallback for a damaged preference file without overwriting it", async () => {
  const parent = join(process.cwd(), ".tmp", "restart3");
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, "prefs-damaged-"));
  const file = join(root, "preferences.json");
  const damaged = Buffer.from('{"format":"1.0.0",');
  try {
    await writeFile(file, damaged);
    const store = new DesktopPreferenceStore(root);
    await expect(store.read()).rejects.toThrow();
    expect(await store.confirmationTheme()).toBe("system");
    await expect(store.update({ language: "en" })).rejects.toThrow();
    expect(await readFile(file)).toEqual(damaged);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("defaults only missing preferences and preserves filesystem errors", async () => {
  const parent = join(process.cwd(), ".tmp", "restart3");
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, "prefs-error-"));
  try {
    const store = new DesktopPreferenceStore(root);
    expect((await store.read()).appearance.theme).toBe("system");
    expect(await store.confirmationTheme()).toBe("system");
    await store.update({
      appearance: {
        version: 1,
        theme: "dark",
        reducedMotion: "off",
        reducedTransparency: false,
      },
    });
    expect(await store.confirmationTheme()).toBe("dark");
    fsHooks.failPath = join(root, "preferences.json");
    fsHooks.error = Object.assign(new Error("synthetic access denied"), {
      code: "EACCES",
    });
    await expect(store.read()).rejects.toMatchObject({ code: "EACCES" });
    await expect(store.confirmationTheme()).rejects.toMatchObject({
      code: "EACCES",
    });
  } finally {
    fsHooks.failPath = "";
    fsHooks.error = undefined;
    await rm(root, { recursive: true, force: true });
  }
});
it("an interrupted language migration does not overwrite preferences changed after interruption", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-language-"));
  const secrets: SecretBackend = {
    health: async () => ({ available: false, backend: "none" }),
    get: async () => undefined,
    set: async () => {},
    delete: async () => {},
    describe: async () => ({ configured: false }),
  };
  try {
    const source = join(root, "old"),
      target = join(root, "new");
    await mkdir(source);
    await mkdir(target);
    await writeFile(
      join(source, "preferences.json"),
      JSON.stringify({ schemaVersion: "1.0.0", language: "en" }),
    );
    class Interrupted extends DesktopPreferenceStore {
      override async update(
        patch: Parameters<DesktopPreferenceStore["update"]>[0],
      ) {
        await super.update(patch);
        throw Error("Synthetic post-write interruption");
      }
    }
    await expect(
      new LegacySettingsMigration(
        target,
        secrets,
        new Interrupted(target),
        source,
        () => secrets,
      ).run(),
    ).rejects.toThrow();
    const store = new DesktopPreferenceStore(target);
    const current = await store.read();
    await store.update({
      language: "zh-CN",
      appearance: { ...current.appearance, theme: "dark" },
    });
    await new LegacySettingsMigration(
      target,
      secrets,
      store,
      source,
      () => secrets,
    ).run();
    expect((await store.read()).language).toBe("zh-CN");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
it("preferences refuse a replaced application directory without writing through it", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-preferences-"));
  try {
    const outside = join(root, "unrelated"),
      linked = join(root, "settings");
    await mkdir(outside);
    await symlink(
      outside,
      linked,
      process.platform === "win32" ? "junction" : "dir",
    );
    await expect(
      new DesktopPreferenceStore(linked).update({ language: "en" }),
    ).rejects.toThrow();
    expect(await readdir(outside)).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
