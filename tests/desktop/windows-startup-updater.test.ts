import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  afterInstallerJournal: undefined as undefined | (() => void),
  duringInstallerVerification: undefined as undefined | (() => void),
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    rename: async (
      source: Parameters<typeof actual.rename>[0],
      destination: Parameters<typeof actual.rename>[1],
    ) => {
      await actual.rename(source, destination);
      if (
        hooks.afterInstallerJournal &&
        String(destination).endsWith("update.json")
      ) {
        const saved = JSON.parse(
          await actual.readFile(destination, "utf8"),
        ) as { stage: string };
        if (saved.stage === "installing") {
          const trigger = hooks.afterInstallerJournal;
          hooks.afterInstallerJournal = undefined;
          trigger();
        }
      }
    },
    open: async (...args: Parameters<typeof actual.open>) => {
      const handle = await actual.open(...args);
      if (
        hooks.duringInstallerVerification &&
        String(args[0]).endsWith(".exe") &&
        args[1] === "r"
      ) {
        const createReadStream = handle.createReadStream.bind(handle);
        handle.createReadStream = (
          ...streamArgs: Parameters<typeof handle.createReadStream>
        ) => {
          const stream = createReadStream(...streamArgs);
          const trigger = hooks.duringInstallerVerification;
          hooks.duringInstallerVerification = undefined;
          return (async function* () {
            for await (const chunk of stream) {
              trigger?.();
              yield chunk;
            }
          })() as unknown as ReturnType<typeof handle.createReadStream>;
        };
      }
      return handle;
    },
  };
});

import {
  DesktopUpdater,
  type UpdaterOptions,
} from "../../apps/desktop/src/updater.js";

afterEach(() => {
  hooks.afterInstallerJournal = undefined;
  hooks.duringInstallerVerification = undefined;
});

async function fixture() {
  const parent = join(process.cwd(), ".tmp", "restart3");
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, "updater-"));
  const artifact = Buffer.from("Synthetic installer. Never executed.");
  const sha256 = createHash("sha256").update(artifact).digest("hex");
  const keys = generateKeyPairSync("ed25519");
  const current = {
    version: "0.2.0-g10.aaaaaaaa",
    channel: "internal_candidate" as const,
    sequence: 1,
    platform: "win32",
    arch: "x64",
    schema: 25,
    sourceCommit: "a".repeat(40),
    migrationSourceSha256: "c".repeat(64),
  };
  const offer = {
    ...current,
    format: "2.0.0",
    version: "0.2.0-g10.bbbbbbbb",
    sourceCommit: "b".repeat(40),
    sequence: 2,
    sha256,
    size: artifact.length,
    unsignedCoreSha256: "d".repeat(64),
    artifactPath: `/artifacts/${sha256}/Sestina.exe`,
    signed: false,
  };
  const payload = JSON.stringify(offer);
  const envelope = {
    payload,
    keyId: "synthetic",
    signature: sign(null, Buffer.from(payload), keys.privateKey).toString(
      "base64",
    ),
  };
  const launchInstaller = vi.fn(() => Promise.resolve());
  const options: UpdaterOptions = {
    directory,
    current,
    source: "https://updates.invalid/candidate.json",
    roots: {
      synthetic: keys.publicKey
        .export({ format: "pem", type: "spki" })
        .toString(),
    },
    fetch: (url) =>
      Promise.resolve(
        new Response(
          url.endsWith("candidate.json") ? JSON.stringify(envelope) : artifact,
        ),
      ),
    beforeInstall: () => Promise.resolve({}),
    preserveProgram: () => Promise.resolve(current.sourceCommit),
    launchInstaller,
    restoreProgram: () => Promise.resolve(),
  };
  return {
    directory,
    options,
    launchInstaller,
    cleanup: () => rm(directory, { recursive: true, force: true }),
  };
}

it.each(["verification", "journal"] as const)(
  "does not launch an installer if suspension interrupts final %s",
  async (phase) => {
    const f = await fixture();
    try {
      const options = {
        ...f.options,
        preserveProgram: () => {
          if (phase === "verification")
            hooks.duringInstallerVerification = () => {
              update.interrupt();
            };
          return Promise.resolve(f.options.current.sourceCommit);
        },
      };
      const update = new DesktopUpdater(options);
      expect((await update.check()).stage).toBe("available");
      expect((await update.download()).stage).toBe("verified");
      if (phase === "journal")
        hooks.afterInstallerJournal = () => {
          update.interrupt();
        };
      expect((await update.install()).stage).toBe("interrupted");
      expect(f.launchInstaller).not.toHaveBeenCalled();
      const saved = JSON.parse(
        await readFile(join(f.directory, "update.json"), "utf8"),
      ) as { stage: string };
      expect(saved.stage).toBe("interrupted");
      const restarted = new DesktopUpdater(options);
      expect((await restarted.initialize()).stage).toBe("interrupted");
      expect(f.launchInstaller).not.toHaveBeenCalled();
    } finally {
      await f.cleanup();
    }
  },
);
