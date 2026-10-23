/// <reference lib="dom" />
import { randomUUID } from "node:crypto";
import type { BrowserWindow as ElectronWindow, BrowserWindowConstructorOptions, Session } from "electron";

export interface ManuscriptPrintHost {
  load(html: string): Promise<void>;
  ready(): Promise<void>;
  print(): Promise<Uint8Array>;
  dispose(): void;
}

/** One owned, inert document. Cancellation destroys its print pipeline, not the research window. */
export async function printFrozenManuscriptPdf(
  html: string, signal: AbortSignal, createHost: () => ManuscriptPrintHost, timeoutMs = 30_000,
): Promise<Uint8Array> {
  if (Buffer.byteLength(html, "utf8") > 32 * 1024 * 1024) throw Error("export_resource_limit");
  const assertActive = () => { if (signal.aborted) throw Error("export_cancelled"); };
  assertActive();
  const host = createHost();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  let phase = "pdf_resource_timeout";
  try {
    const stopped = new Promise<never>((_resolve, reject) => {
      abort = () => { reject(Error("export_cancelled")); };
      signal.addEventListener("abort", abort, { once: true });
      timer = setTimeout(() => { reject(Error(phase)); }, timeoutMs);
    });
    return await Promise.race([(async () => {
      await host.load(html);
      assertActive();
      await host.ready();
      assertActive();
      phase = "pdf_print_timeout";
      const bytes = await host.print();
      assertActive();
      if (bytes.byteLength > 32 * 1024 * 1024) throw Error("export_resource_limit");
      if (bytes.byteLength < 20 || Buffer.from(bytes.subarray(0, 5)).toString() !== "%PDF-") throw Error("pdf_invalid_output");
      return Uint8Array.from(bytes);
    })(), stopped]);
  } finally {
    if (timer) clearTimeout(timer);
    if (abort) signal.removeEventListener("abort", abort);
    host.dispose();
  }
}

// This source is fixed application code executed in an isolated world. No manuscript
// strings, links, or metadata are interpolated into executable code.
async function documentReady() {
  try {
    await document.fonts.ready;
    const canvas = document.createElement("canvas"), context = canvas.getContext("2d");
    if (!context) return { error: "pdf_font_unavailable" };
    const installed = (family: string, sample: string) => ["monospace", "serif", "sans-serif"].some(fallback => {
      context.font = `24px ${fallback}`;
      const baseline = context.measureText(sample).width;
      context.font = `24px "${family}", ${fallback}`;
      return Math.abs(context.measureText(sample).width - baseline) > 0.01;
    });
    const latin = ["Times New Roman", "Liberation Serif", "Noto Serif", "Arial"].find(font => installed(font, "MWil012345 Research"));
    // Han glyphs commonly have identical full-width advances across installed
    // fonts and their generic fallbacks. Mixed Latin widths distinguish those
    // families without mistaking an installed CJK font for a missing one.
    const cjk = ["SimSun", "Microsoft YaHei", "Noto Serif CJK SC", "Source Han Serif SC", "Songti SC"].find(font => installed(font, "研究中文数值图形测试 MWil012345"));
    if (!latin || /\p{Script=Han}/u.test(document.body.textContent) && !cjk) return { error: "pdf_font_unavailable" };
    document.documentElement.style.setProperty("--manuscript-latin", `"${latin}"`);
    document.documentElement.style.setProperty("--manuscript-cjk", `"${cjk ?? latin}"`);
    await document.fonts.load(`11pt "${latin}"`, "Research 012345");
    if (cjk) await document.fonts.load(`11pt "${cjk}"`, "研究数值");
    await document.fonts.ready;
    const images = Array.from(document.images);
    if (images.length > 64) return { error: "export_resource_limit" };
    for (const image of images) {
      if (!image.src.startsWith("data:image/png;base64,")) return { error: "pdf_resource_missing" };
      try { await image.decode(); } catch { return { error: "pdf_image_decode_failed" }; }
      if (!image.complete || image.naturalWidth === 0 || image.naturalHeight === 0) return { error: "pdf_image_decode_failed" };
      if (image.naturalWidth * image.naturalHeight > 16_777_216) return { error: "export_resource_limit" };
    }
    await new Promise<void>(resolve => { requestAnimationFrame(() => { requestAnimationFrame(() => { resolve(); }); }); });
    // A4 content width is fixed in the print stylesheet. Reject clipping instead
    // of shrinking the document until a wide table merely fits.
    if (document.body.scrollWidth > document.body.clientWidth + 2) return { error: "pdf_layout_overflow" };
    if (Array.from(document.querySelectorAll("tr, figure")).some(element => element.getBoundingClientRect().height > 970)) return { error: "pdf_layout_overflow" };
    return { error: null };
  } catch { return { error: "pdf_resource_failed" }; }
}

export function createElectronManuscriptPrintHost(
  createWindow: (options: BrowserWindowConstructorOptions) => ElectronWindow,
  printSession: Session,
): ManuscriptPrintHost {
  const url = `sestina://print/${randomUUID()}`;
  let html = "";
  printSession.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false); });
  printSession.setPermissionCheckHandler(() => false);
  printSession.setSpellCheckerEnabled(false);
  printSession.setSpellCheckerLanguages([]);
  printSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: details.url !== url && !details.url.startsWith("data:image/png;base64,") });
  });
  printSession.protocol.handle("sestina", request => new Response(request.url === url && request.method === "GET" ? html : null, {
    status: request.url === url && request.method === "GET" ? 200 : 403,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    },
  }));
  let window: ElectronWindow;
  try {
    window = createWindow({ show: false, width: 900, height: 1100, webPreferences: {
      session: printSession, sandbox: true, nodeIntegration: false, contextIsolation: true, webSecurity: true,
      spellcheck: false, devTools: false, backgroundThrottling: false,
    } });
  } catch {
    printSession.protocol.unhandle("sestina");
    printSession.webRequest.onBeforeRequest(null);
    throw Error("pdf_resource_failed");
  }
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", event => { event.preventDefault(); });
  window.webContents.on("will-attach-webview", event => { event.preventDefault(); });
  return {
    async load(value) {
      html = value;
      try { await window.loadURL(url); } catch { throw Error("pdf_resource_missing"); }
    },
    async ready() {
      const result = await window.webContents.executeJavaScriptInIsolatedWorld(73, [{ code: `(${documentReady.toString()})()` }])
        .catch(() => { throw Error("pdf_resource_failed"); }) as { error: string | null };
      if (result.error) throw Error(result.error);
    },
    async print() {
      return window.webContents.printToPDF({ pageSize: "A4", preferCSSPageSize: true, printBackground: false,
        displayHeaderFooter: true, headerTemplate: "<span></span>",
        footerTemplate: '<div style="font:9px Arial;width:100%;text-align:center;color:#000"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
        margins: { top: 0.79, bottom: 0.79, left: 0.79, right: 0.79 }, generateTaggedPDF: true })
        .catch(() => { throw Error("print_failed"); });
    },
    dispose() {
      html = "";
      if (!window.isDestroyed()) window.destroy();
      printSession.protocol.unhandle("sestina");
      printSession.webRequest.onBeforeRequest(null);
    },
  };
}
