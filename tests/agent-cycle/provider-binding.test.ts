import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ProviderConfigurationService,
  createFileProviderConfigStore,
  createKernelOpenAICompatibleProvider,
} from "@sestina/application";
import type { SecretBackend } from "@sestina/core";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "sestina-binding-"));
  roots.push(root);
  const values = new Map<string, string>();
  const secrets: SecretBackend = {
    get: async (ref) => values.get(ref),
    set: async (ref, value) => {
      values.set(ref, value);
    },
    delete: async (ref) => {
      values.delete(ref);
    },
    describe: async (ref) => ({ configured: values.has(ref) }),
    health: async () => ({ available: true, backend: "dpapi" }),
  };
  const filePath = join(root, "provider.json");
  return {
    secrets,
    values,
    filePath,
    service: () =>
      new ProviderConfigurationService(
        createFileProviderConfigStore({ filePath }),
        secrets,
      ),
  };
}
const input = {
  providerId: "synthetic",
  baseUrl: "http://127.0.0.1:19876/tenant-a",
  model: "synthetic",
  timeoutMs: 1000,
};

describe("W03 production Provider binding", () => {
  it("does not inherit a key across full routes; ordinary limits retain it", async () => {
    const { service } = await setup();
    const s = service();
    await s.save({ ...input, apiKey: "fake-tenant-a" });
    await s.save({ ...input, timeoutMs: 2000 });
    expect((await s.loadRuntimeSnapshot())?.apiKey).toBe("fake-tenant-a");
    await s.save({
      ...input,
      baseUrl: input.baseUrl.replace("tenant-a", "tenant-b"),
    });
    expect((await s.loadRuntimeSnapshot())?.apiKey).toBeUndefined();
  });
  it("allocates unique generations across independent file-store instances", async () => {
    const { service } = await setup();
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        service().save({ ...input, model: `model-${i}` }),
      ),
    );
    expect(new Set(results.map((r) => r.generation)).size).toBe(8);
    expect((await service().status()).config?.generation).toBe(8);
  });
  it("serializes a pending secret save and deletion; an explicit later save can recreate", async () => {
    const { service, secrets } = await setup();
    let unblock!: () => void;
    let entered!: () => void;
    const wait = new Promise<void>((r) => {
      unblock = r;
    });
    const started = new Promise<void>((r) => {
      entered = r;
    });
    const original = secrets.set;
    secrets.set = async (ref, value) => {
      entered();
      await wait;
      await original(ref, value);
    };
    const save = service().save({ ...input, apiKey: "fake-key" });
    await started;
    const deletion = service().deleteConfig();
    unblock();
    await Promise.all([save, deletion]);
    expect((await service().status()).mode).toBe("offline_ledger");
    const fresh = await service().save(input);
    expect(fresh.generation).toBeGreaterThan(2);
    expect((await service().loadRuntimeSnapshot())?.apiKey).toBeUndefined();
  });
  it.each([16385, 32768])(
    "rejects %i tokens when saving",
    async (maxOutputTokens) => {
      const { service } = await setup();
      await expect(
        service().save({ ...input, maxOutputTokens }),
      ).rejects.toMatchObject({ code: "invalid_provider_config" });
    },
  );
  it("binds actual request route and rejects a stale snapshot before any fetch", async () => {
    const { service } = await setup();
    const s = service();
    await s.save(input);
    const snapshot = (await s.loadRuntimeSnapshot())!;
    let sends = 0;
    const p = createKernelOpenAICompatibleProvider(snapshot, async () => {
      sends++;
      return new Response("{}");
    });
    expect(p.identity).toMatchObject({
      endpoint: `${input.baseUrl}/chat/completions`,
    });
    await s.save({
      ...input,
      baseUrl: input.baseUrl.replace("tenant-a", "tenant-b"),
    });
    await expect(
      p.send("{}", new AbortController().signal),
    ).rejects.toMatchObject({ code: "configuration_changed" });
    expect(sends).toBe(0);
  });
  it("keeps the published credential on vault failure, and disables binding before failed deletion", async () => {
    const { service, secrets, values } = await setup();
    const s = service();
    const before = await s.save({ ...input, apiKey: "fake-old" });
    const set = secrets.set;
    secrets.set = async (ref, value) => {
      await set(ref, value);
      throw Error("synthetic vault partial failure");
    };
    await expect(
      s.save({ ...input, apiKey: "fake-new" }),
    ).rejects.toMatchObject({ code: "secure_storage_unavailable" });
    expect((await s.status()).config).toEqual(before);
    expect((await s.loadRuntimeSnapshot())?.apiKey).toBe("fake-old");
    const snapshot = (await s.loadRuntimeSnapshot())!;
    secrets.delete = async () => {
      throw Error("synthetic vault offline");
    };
    await expect(s.deleteSecret()).rejects.toMatchObject({
      code: "secure_storage_unavailable",
    });
    expect((await s.status()).config?.credentialRef).toBeUndefined();
    let sent = false;
    await expect(
      snapshot.dispatch!(() => {
        sent = true;
      }),
    ).rejects.toMatchObject({ code: "configuration_changed" });
    expect(sent).toBe(false);
    secrets.delete = async (ref) => {
      values.delete(ref);
    };
    await s.deleteSecret();
    expect(values.size).toBe(0);
  });
});
