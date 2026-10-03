import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  createKernelProject,
  migrateAgentProject,
  openResearchDeliberationKernel,
} from "@sestina/core";
import * as storage from "@sestina/storage";

async function inventory(
  root: string,
  prefix = "",
): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const item of (await readdir(root, { withFileTypes: true })).sort(
    (a, b) => a.name.localeCompare(b.name),
  )) {
    const name = `${prefix}${item.name}`,
      path = join(root, item.name);
    if (item.isDirectory()) {
      files[`${name}/`] = "directory";
      Object.assign(files, await inventory(path, `${name}/`));
    } else {
      expect(item.isFile()).toBe(true);
      files[name] = createHash("sha256")
        .update(await readFile(path))
        .digest("hex");
    }
  }
  return files;
}

it("bounded acquisition retries cannot steal a persistent writer or start migration work", async () => {
  const root = await mkdtemp(join(tmpdir(), "sestina-migration-lease-"));
  let lease: ReturnType<typeof storage.acquireProjectWriteLease> | undefined;
  try {
    await createKernelProject({
      projectPath: root,
      title: "Synthetic lease boundary",
      confirmed: true,
    });
    const kernel = await openResearchDeliberationKernel(root, {
      resolveUser: () => undefined,
    });
    kernel.close();
    const path = join(root, ".sestina/state.sqlite");
    lease = storage.acquireProjectWriteLease(path);
    const before = await inventory(root);
    const acquire = storage.acquireProjectWriteLease;
    const attempts = vi
      .spyOn(storage, "acquireProjectWriteLease")
      .mockImplementation(acquire);
    const migrationWork = vi.fn();
    await expect(
      migrateAgentProject({ projectRoot: root, faultInjection: migrationWork }),
    ).rejects.toMatchObject({ code: "storage_busy" });
    expect(attempts).toHaveBeenCalledTimes(11);
    expect(migrationWork).not.toHaveBeenCalled();
    expect(await inventory(root)).toEqual(before);
    // The original owner still holds the lease after the retry budget expires.
    expect(() => acquire(path)).toThrow();
    attempts.mockRestore();
    lease.release();
    lease = undefined;
    // A caller's explicit subsequent open succeeds once the owner releases.
    await expect(
      migrateAgentProject({ projectRoot: root }),
    ).resolves.toMatchObject({
      state: "already_current",
      targetSchema: storage.AGENT_SCHEMA_VERSION,
    });
  } finally {
    vi.restoreAllMocks();
    lease?.release();
    await rm(root, { recursive: true, force: true });
  }
});
