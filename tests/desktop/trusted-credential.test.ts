import { EventEmitter } from "node:events";
import { describe, it, expect, vi } from "vitest";
const fake = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), windows: [] as any[] }));
vi.mock("../../apps/desktop/node_modules/electron/index.js", () => ({
  session: {
    fromPartition: (partition: string) => ({
      partition,
      enabled: true,
      languages: ["en-US"],
      setSpellCheckerEnabled(value: boolean) { this.enabled = value; },
      setSpellCheckerLanguages(value: string[]) { this.languages = value; },
    }),
  },
  ipcMain: { handle: (name: string, fn: (...args: any[]) => any) => fake.handlers.set(name, fn), removeHandler: (name: string) => fake.handlers.delete(name) },
  BrowserWindow: class extends EventEmitter {
    destroyed = false;
    webContents = Object.assign(new EventEmitter(), { mainFrame: { url: "" }, setZoomFactor() {}, setWindowOpenHandler() {}, session: { setPermissionRequestHandler() {} } });
    constructor(readonly options: any) {
      super();
      this.atCreation = options.webPreferences.session && {
        partition: options.webPreferences.session.partition,
        enabled: options.webPreferences.session.enabled,
        languages: [...options.webPreferences.session.languages],
      };
      fake.windows.push(this);
    }
    readonly atCreation?: { partition: string; enabled: boolean; languages: string[] };
    setMenu() {} show() {} isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.emit("closed"); }
    loadFile(path: string) { this.webContents.mainFrame.url = new URL(`file:///${path.replaceAll("\\", "/")}`).href; return Promise.resolve(); }
  },
}));
import { showTrustedCredential } from "../../apps/desktop/src/trusted-preview.js";
import { decodeDesktopHostExecutionStatus } from "../../packages/application-ports/src/index.js";
it("projects only an explicit Pi loopback synthetic endpoint; other HTTP origins and Hosts remain rejected", () => {
  const status = { product: "pi-cli", configured: true, credentialConfigured: true, credentialVariable: "OPENAI_API_KEY", lifetime: "project_session", generation: 1, requestedModel: "synthetic",
    network: { origin: "http://127.0.0.1:9001", maxConnections: 1, maxBytes: 65536, maxDurationMs: 1000 } };
  expect(decodeDesktopHostExecutionStatus(status)).toEqual(status);
  for (const origin of ["http://localhost:9001", "http://127.0.0.2:9001", "http://example.com", "http://127.0.0.1:9001/path"])
    expect(() => decodeDesktopHostExecutionStatus({ ...status, network: { ...status.network, origin } })).toThrow("invalid_payload");
  expect(() => decodeDesktopHostExecutionStatus({ ...status, product: "codex-cli" })).toThrow("invalid_payload");
});
describe("main-owned credential entry", () => {
  it("disables dictionary activity before constructing each isolated trusted window", async () => {
    const parent = Object.assign(new EventEmitter(), { webContents: { getZoomFactor: () => 1 } });
    const partitions = new Set<string>();
    for (const language of ["en", "zh-CN"]) {
      const signal = new AbortController();
      const result = showTrustedCredential(parent as never, language, "system", signal.signal);
      const current = fake.windows.at(-1);
      signal.abort();
      await expect(result).resolves.toBeUndefined();
      expect(current.atCreation).toMatchObject({ enabled: false, languages: [] });
      expect(current.atCreation.partition).toMatch(/^trusted-[a-f0-9-]+$/);
      expect(current.options.webPreferences.spellcheck).toBe(false);
      partitions.add(current.atCreation.partition);
    }
    expect(partitions.size).toBe(2);
  });
  it("rejects research-window and malformed replies, returns only the isolated window value, and removes handlers", async () => {
    const parent = Object.assign(new EventEmitter(), { webContents: { getZoomFactor: () => 2 } });
    const result = showTrustedCredential(parent as never, "zh");
    const window = fake.windows.at(-1), event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
    const model = fake.handlers.get("sestina:trusted:get")!(event);
    expect(window.options.webPreferences).toMatchObject({ sandbox: true, nodeIntegration: false, contextIsolation: true, webSecurity: true, devTools: false });
    expect(() => fake.handlers.get("sestina:trusted:reply")!({ ...event, sender: {} }, { previewId: model.previewId, decision: "confirm", credential: "synthetic-only" })).toThrow("invalid_sender");
    expect(() => fake.handlers.get("sestina:trusted:reply")!(event, { previewId: model.previewId, decision: "confirm", credential: "synthetic\ninvalid" })).toThrow("invalid_payload");
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1000);
    fake.handlers.get("sestina:trusted:reply")!(event, { previewId: model.previewId, decision: "confirm", credential: "synthetic-only" });
    await expect(result).resolves.toBe("synthetic-only");
    expect(fake.handlers.size).toBe(0); expect(window.destroyed).toBe(true);
    vi.restoreAllMocks();
  });
  it("destroys a pending entry on authority revocation without returning any value", async () => {
    const parent = Object.assign(new EventEmitter(), { webContents: { getZoomFactor: () => 1 } }), abort = new AbortController();
    const result = showTrustedCredential(parent as never, "en", "dark", abort.signal);
    abort.abort(); await expect(result).resolves.toBeUndefined(); expect(fake.handlers.size).toBe(0);
  });
});
