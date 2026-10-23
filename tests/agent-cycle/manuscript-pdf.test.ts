import { expect, it } from "vitest";
import { printFrozenManuscriptPdf, type ManuscriptPrintHost } from "../../apps/desktop/src/manuscript-pdf.js";

function fixture(failure?: "load" | "ready" | "print") {
  const events: string[] = [];
  const host: ManuscriptPrintHost = {
    load: () => { events.push("load"); if (failure === "load") throw Error("pdf_resource_missing"); return Promise.resolve(); },
    ready: () => { events.push("ready"); if (failure === "ready") throw Error("pdf_image_decode_failed"); return Promise.resolve(); },
    print: () => { events.push("print"); if (failure === "print") throw Error("print_failed"); return Promise.resolve(Buffer.from("%PDF-1.7\nverified document\n%%EOF")); },
    dispose: () => { events.push("dispose"); },
  };
  return { events, host };
}

it("waits for fonts and all images before printing and always releases the owned host", async () => {
  const { events, host } = fixture();
  const bytes = await printFrozenManuscriptPdf("<p>frozen</p>", new AbortController().signal, () => host);
  expect(Buffer.from(bytes).toString()).toContain("%PDF-");
  expect(events).toEqual(["load", "ready", "print", "dispose"]);
});

it.each(["load", "ready", "print"] as const)("fails closed and releases resources after %s failure", async failure => {
  const { events, host } = fixture(failure);
  await expect(printFrozenManuscriptPdf("<p>frozen</p>", new AbortController().signal, () => host)).rejects.toThrow();
  expect(events.at(-1)).toBe("dispose");
  if (failure !== "print") expect(events).not.toContain("print");
});

it("cancels pending resource readiness promptly and never prints stale content", async () => {
  const { events, host } = fixture();
  host.ready = () => new Promise(() => undefined);
  const controller = new AbortController();
  const pending = printFrozenManuscriptPdf("<p>frozen</p>", controller.signal, () => host);
  await Promise.resolve();
  controller.abort();
  await expect(pending).rejects.toThrow("export_cancelled");
  expect(events).not.toContain("print");
  expect(events.at(-1)).toBe("dispose");
});

it("bounds resource waiting and distinguishes timeout and oversized resources", async () => {
  const { events, host } = fixture();
  host.ready = () => new Promise(() => undefined);
  await expect(printFrozenManuscriptPdf("<p>frozen</p>", new AbortController().signal, () => host, 5)).rejects.toThrow("pdf_resource_timeout");
  expect(events.at(-1)).toBe("dispose");
  await expect(printFrozenManuscriptPdf("a".repeat(32 * 1024 * 1024 + 1), new AbortController().signal, () => host)).rejects.toThrow("export_resource_limit");
});
