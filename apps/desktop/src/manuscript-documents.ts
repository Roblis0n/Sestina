import { createHash, randomUUID } from "node:crypto";
import { createManuscriptArchive, type ManuscriptHandoffFile } from "@sestina/core";

export const manuscriptLayoutVersion = "sestina-a4-single-column/1.0.0";
export type ManuscriptFileFormat = "docx" | "pdf";
export const manuscriptFileNames = { docx: "研究稿件.docx", pdf: "研究稿件.pdf" } as const;
export const manuscriptMimeTypes = { docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", pdf: "application/pdf" } as const;
export const documentByteHash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

/** Add only explicitly requested documents. Existing raw attachment selection is unchanged. */
export function augmentManuscriptHandoff(
  base: readonly ManuscriptHandoffFile[],
  generated: readonly { format: ManuscriptFileFormat; bytes: Uint8Array }[],
  metadata: { projectionHash: string; artifactId: string; revisionId: string; layoutVersion: string; generatorVersion: string },
): ManuscriptHandoffFile[] {
  const additions: ManuscriptHandoffFile[] = generated.map(({ format, bytes }) => ({
    name: manuscriptFileNames[format], encoding: "base64", mimeType: manuscriptMimeTypes[format],
    base64: Buffer.from(bytes).toString("base64"), bytes: bytes.byteLength, digest: documentByteHash(bytes),
  }));
  const index = base.find(file => file.name === "来源与运行索引.json");
  if (!index || index.encoding === "base64") throw Error("handoff_required_file_missing");
  const parsed = JSON.parse(index.text) as Record<string, unknown>;
  const records = additions.map(file => ({ path: file.name, mimeType: file.mimeType, encoding: file.encoding, bytes: file.bytes, digest: file.digest }));
  const existingFiles: unknown[] = Array.isArray(parsed.files) ? parsed.files as unknown[] : [];
  const text = JSON.stringify({ ...parsed, documentExports: { ...metadata, files: records },
    files: [...existingFiles, ...records] }, null, 2);
  const result: ManuscriptHandoffFile[] = [...base.map(file => file.name === index.name ? {
    name: index.name, mimeType: "application/json", encoding: "utf8" as const, text, bytes: Buffer.byteLength(text), digest: documentByteHash(text),
  } : file), ...additions];
  createManuscriptArchive(result);
  return result;
}

export interface PendingManuscriptExport {
  requestId: string;
  signal: AbortSignal;
}

/** Only one retained document and one print pipeline per desktop research session. */
export class FrozenManuscriptExports<T = unknown> {
  private active?: { request: PendingManuscriptExport; controller: AbortController };
  private frozen?: { exportId: string; requestId: string; value: T };
  begin(requestId: string): PendingManuscriptExport {
    if (this.active) throw Error("export_in_progress");
    if (!requestId || requestId.length > 128) throw Error("invalid_payload");
    this.frozen = undefined;
    const controller = new AbortController();
    const request = { requestId, signal: controller.signal };
    this.active = { request, controller };
    return request;
  }
  complete(request: PendingManuscriptExport, value: T) {
    if (this.active?.request !== request || request.signal.aborted) throw Error("export_cancelled");
    const exportId = randomUUID();
    this.frozen = { exportId, requestId: request.requestId, value };
    this.active = undefined;
    return exportId;
  }
  finish(request: PendingManuscriptExport) {
    if (this.active?.request === request) this.active = undefined;
  }
  get(exportId: string): T {
    if (this.frozen?.exportId !== exportId) throw Error("export_preview_expired");
    return this.frozen.value;
  }
  release(input: { requestId?: string; exportId?: string }) {
    if (input.requestId && this.active?.request.requestId === input.requestId) {
      this.active.controller.abort();
      // Keep ownership until finally/disposal: a second request must not reuse
      // the print session while the cancelled Chromium pipeline is unwinding.
    }
    if (this.frozen && (input.exportId === this.frozen.exportId || input.requestId === this.frozen.requestId)) this.frozen = undefined;
  }
  clear() {
    this.active?.controller.abort();
    this.frozen = undefined;
  }
}
