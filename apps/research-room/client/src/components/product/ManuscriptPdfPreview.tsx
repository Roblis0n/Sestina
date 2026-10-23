import { useEffect, useRef, useState } from "react";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";
import { Button } from "../primitives/Button.js";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type PdfDocument = Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;
function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value), bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function ManuscriptPdfPreview({
  base64,
  digest,
  en,
}: {
  base64: string;
  digest: string;
  en: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [document, setDocument] = useState<PdfDocument | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [width, setWidth] = useState(720);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [pageState, setPageState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    if (!container) return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (next && Number.isFinite(next)) setWidth(Math.min(1200, Math.max(240, next)));
    });
    observer.observe(container);
    return () => { observer.disconnect(); };
  }, [container]);

  useEffect(() => {
    const lifecycle = { cancelled: false };
    const isCancelled = () => lifecycle.cancelled;
    let loading: ReturnType<typeof pdfjs.getDocument> | undefined;
    setState("loading"); setPageState("loading"); setDocument(null); setPageNumber(1);
    void (async () => {
      try {
        const bytes = decodeBase64(base64);
        const hash = await crypto.subtle.digest("SHA-256", bytes);
        const actualDigest = [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        if (actualDigest !== digest) throw Error("pdf_digest_mismatch");
        if (isCancelled()) return;
        loading = pdfjs.getDocument({
          data: bytes,
          isEvalSupported: false,
          useSystemFonts: false,
          useWorkerFetch: false,
          useWasm: false,
          disableAutoFetch: true,
          stopAtErrors: true,
        });
        const loaded = await loading.promise;
        if (isCancelled()) { void loading.destroy(); return; }
        setDocument(loaded); setPageNumber(1); setPageState("loading"); setState("ready");
      } catch {
        if (!isCancelled()) { setDocument(null); setState("failed"); setPageState("failed"); }
      }
    })();
    return () => { lifecycle.cancelled = true; void loading?.destroy(); };
  }, [base64, digest]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!document || !canvas) return;
    let cancelled = false;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) { setPageState("failed"); return; }
    let renderTask: ReturnType<Awaited<ReturnType<PdfDocument["getPage"]>>["render"]> | undefined;
    setPageState("loading");
    void document.getPage(pageNumber).then((page) => {
      if (cancelled) return;
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(1.65, Math.max(0.25, (width - 24) / baseViewport.width));
      const viewport = page.getViewport({ scale });
      const pixelRatio = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      canvas.width = Math.ceil(viewport.width * pixelRatio);
      canvas.height = Math.ceil(viewport.height * pixelRatio);
      canvas.style.width = `${Math.ceil(viewport.width)}px`;
      canvas.style.height = `${Math.ceil(viewport.height)}px`;
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, viewport.width, viewport.height);
      renderTask = page.render({ canvas, canvasContext: context, viewport, background: "#ffffff" });
      return renderTask.promise;
    }).then(() => {
      if (!cancelled) setPageState("ready");
    }).catch(() => {
      if (!cancelled) setPageState("failed");
    });
    return () => { cancelled = true; renderTask?.cancel(); };
  }, [document, pageNumber, width]);

  const say = (zh: string, english: string) => en ? english : zh;
  return <section className="manuscript-pdf-preview" data-testid="manuscript-pdf-preview" aria-label={say("PDF 分页预览", "Paginated PDF preview")} ref={setContainer}>
    {state === "loading" && <p role="status">{say("正在读取已生成的 PDF…", "Loading the generated PDF…")}</p>}
    {state === "failed" && <p role="status">{say("PDF 预览无法读取这份已生成文件。", "The generated PDF could not be opened for preview.")}</p>}
    {document && <>
      <div className="manuscript-pdf-page-controls">
        <Button variant="quiet" disabled={pageNumber <= 1 || pageState === "loading"} onClick={() => { setPageNumber((page) => Math.max(1, page - 1)); }}>{say("上一页", "Previous page")}</Button>
        <span aria-live="polite">{say("第", "Page ")} {pageNumber} / {document.numPages}</span>
        <Button variant="quiet" disabled={pageNumber >= document.numPages || pageState === "loading"} onClick={() => { setPageNumber((page) => Math.min(document.numPages, page + 1)); }}>{say("下一页", "Next page")}</Button>
      </div>
      <div className="manuscript-pdf-page" aria-busy={pageState === "loading"}>
        {pageState === "loading" && <p role="status">{say("正在排版此页…", "Rendering this page…")}</p>}
        {pageState === "failed" && <p role="status">{say("此页无法显示；保存文件不会改用另一份内容。", "This page could not be displayed. Saving remains bound to these same PDF bytes.")}</p>}
        <canvas ref={canvasRef} data-testid="manuscript-pdf-page-canvas" aria-label={say(`PDF 第 ${pageNumber} 页`, `PDF page ${pageNumber}`)} hidden={pageState !== "ready"} />
      </div>
    </>}
  </section>;
}
