import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KernelApplicationApi } from "@sestina/application";
import { ResearchDeliberationKernel } from "@sestina/core";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  while (cleanups.length) await cleanups.pop()!();
});
const response = () => new Response(JSON.stringify({
  status: "ok", message: { DOI: "10.5555/synthetic", title: ["Synthetic title"] },
}), { status: 200, headers: { "content-type": "application/json" } });
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "sestina-metadata-"));
  const api = new KernelApplicationApi({});
  cleanups.push(async () => { api.close(); await rm(root, { recursive: true, force: true }); });
  await api.create({ projectPath: root, title: "Synthetic metadata query", confirmed: true });
  const query = (requestId: string, value = "10.5555/synthetic") => api.execute({
    projectId: api.status().projectId, action: "workflow_metadata_query", confirmed: true,
    input: { requestId, enabled: true, capability: "crossref", query: { kind: "doi", value } },
  }) as Promise<{ candidateId: string; result: { status: string; retrievedAt?: string; queryDigest: string } }>;
  return { root, api, query };
}

describe("W18 metadata queries through the production API", () => {
  it("reuses the durable observation, including after reopening, and requires a new request for another fetch", async () => {
    const fetch = vi.fn(async () => response()); vi.stubGlobal("fetch", fetch);
    const f = await fixture(), first = await f.query("once"), second = await f.query("once");
    expect(second).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);
    f.api.close(); await f.api.open({ projectPath: f.root });
    expect(await f.query("once")).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(f.query("once", "10.5555/different")).rejects.toThrow("idempotency_conflict");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await f.query("explicit-new-request")).candidateId).not.toBe(first.candidateId);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("coalesces simultaneous requests and rejects a conflicting query before sending it", async () => {
    let release!: () => void, started!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const invoked = new Promise<void>(resolve => { started = resolve; });
    const fetch = vi.fn(async () => { started(); await gate; return response(); }); vi.stubGlobal("fetch", fetch);
    const f = await fixture(), first = f.query("concurrent");
    await invoked;
    const second = f.query("concurrent");
    const conflict = f.query("concurrent", "10.5555/different");
    // Attach rejection immediately while the shared synthetic response is held.
    const rejected = expect(conflict).rejects.toThrow("idempotency_conflict");
    release();
    await rejected;
    expect(await second).toEqual(await first);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("preserves uncertainty after result persistence fails and never resends that request after reopen", async () => {
    const fetch = vi.fn(async () => response()); vi.stubGlobal("fetch", fetch);
    const f = await fixture();
    const original = ResearchDeliberationKernel.prototype.intakeMaterial;
    const intake = vi.spyOn(ResearchDeliberationKernel.prototype, "intakeMaterial").mockImplementation(function(input, capability, bytes) {
      if ((input as { name?: string }).name === "文献元数据查询.json") return Promise.reject(new Error("synthetic_result_storage_failure"));
      return original.call(this, input, capability, bytes);
    });
    await expect(f.query("interrupted")).rejects.toThrow("synthetic_result_storage_failure");
    intake.mockRestore();
    f.api.close(); await f.api.open({ projectPath: f.root });
    const uncertain = await f.query("interrupted");
    expect(uncertain.result.status).toBe("query_uncertain");
    expect(uncertain.result.retrievedAt).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(f.query("interrupted", "10.5555/different")).rejects.toThrow("idempotency_conflict");
    expect((await f.query("manual-new-request")).result.status).toBe("metadata_found");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("records a network failure once and links the observed result to its prepared intent", async () => {
    const fetch = vi.fn(async () => { throw new Error("synthetic_network_failure"); }); vi.stubGlobal("fetch", fetch);
    const f = await fixture(), result = await f.query("failed");
    expect(result.result.status).toBe("query_failed");
    expect(await f.query("failed")).toEqual(result);
    expect(fetch).toHaveBeenCalledTimes(1);
    const source = await f.api.execute({ projectId: f.api.status().projectId, action: "material_source", input: { candidateId: result.candidateId } }) as { material: { derivedFromCandidateIds: string[] } };
    expect(source.material.derivedFromCandidateIds).toHaveLength(1);
    const intent = await f.api.execute({ projectId: f.api.status().projectId, action: "material_source", input: { candidateId: source.material.derivedFromCandidateIds[0] } }) as { text: string };
    expect(JSON.parse(intent.text)).toMatchObject({ state: "prepared", requestId: "failed", queryDigest: result.result.queryDigest });
  });
});
