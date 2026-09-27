import { parentPort, workerData } from "node:worker_threads";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { SaxesParser } from "saxes";
import { parse as parseCsv } from "csv-parse/sync";
import type {
  MaterialFragment,
  MaterialLocator,
  ManagedMaterial,
} from "@sestina/research";

export const MATERIAL_LIMITS = Object.freeze({
  fileBytes: 32 * 1024 * 1024,
  expandedBytes: 64 * 1024 * 1024,
  outputBytes: 2 * 1024 * 1024,
  fragments: 20000,
  pages: 500,
  timeoutMs: 15000,
  memoryMb: 256,
});
export interface ParsedMaterial {
  text: string;
  fragments: MaterialFragment[];
  parser: string;
  encoding: ManagedMaterial["encoding"];
  availability: ManagedMaterial["availability"];
  gaps: string[];
}
/** Internal main-to-worker receipt. The Kernel validates formats through the public
 * research contracts before issuing this digest-bound receipt; external callers
 * cannot supply workerData through the material intake API. */
export interface StructuredMaterialValidation {
  format: "json" | "bib" | "ris" | "ipynb";
  bytesDigest: string;
  notebook?: { cellCount: number; hiddenCellCount: number; outputCount: number; activeMimeCount: number };
}
function fail(code: string): never {
  throw Object.assign(new Error(code), { code });
}
function decode(bytes: Uint8Array): {
  text: string;
  encoding: ParsedMaterial["encoding"];
} {
  const encoding =
    bytes[0] === 255 && bytes[1] === 254
      ? "utf-16le"
      : bytes[0] === 254 && bytes[1] === 255
        ? "utf-16be"
        : "utf-8";
  try {
    return {
      text: new TextDecoder(encoding, { fatal: true }).decode(bytes),
      encoding,
    };
  } catch {
    return fail("material_encoding_unsupported");
  }
}
/** Pure local parsing. No URL, file path, network, macro or script execution port. */
export async function parseMaterialBytes(
  name: string,
  bytes: Uint8Array,
  structuredValidation?: StructuredMaterialValidation,
): Promise<ParsedMaterial> {
  if (bytes.byteLength > MATERIAL_LIMITS.fileBytes) fail("material_too_large");
  const extension = name.split(".").at(-1)?.toLowerCase();
  const out: ParsedMaterial = {
    text: "",
    fragments: [],
    parser: "sestina-text/1",
    encoding: "utf-8",
    availability: "parsed",
    gaps: [],
  };
  const structured = ["json", "bib", "ris", "ipynb"].includes(extension ?? "");
  if (structured) {
    if (!structuredValidation || structuredValidation.format !== extension ||
      structuredValidation.bytesDigest !== createHash("sha256").update(bytes).digest("hex"))
      fail("material_invalid_format");
    out.parser = extension === "bib" ? "sestina-bibtex/1" : extension === "ris" ? "sestina-ris/1" : extension === "ipynb" ? "sestina-nbformat-text/1" : "sestina-json/1";
    if (extension === "ipynb") {
      const notebook = structuredValidation.notebook;
      if (!notebook || Object.values(notebook).some((count) => !Number.isSafeInteger(count) || count < 0)) fail("material_invalid_format");
      out.gaps.push(
        "Notebook import: external_unverified; not_executed by Sestina. Historical execution_count and outputs are not evidence of a current Job.",
        `Notebook has ${notebook.cellCount} cells, ${notebook.hiddenCellCount} hidden cells, ${notebook.outputCount} historical outputs and ${notebook.activeMimeCount} active MIME outputs. JSON source text is preserved; no cells, HTML, JavaScript, SVG or external resources are executed or rendered.`,
      );
    }
  }
  let outputBytes = 0;
  const add = (
    text: string,
    location: Omit<MaterialLocator, "start" | "end">,
  ) => {
    outputBytes += Buffer.byteLength(text) + 1;
    if (
      outputBytes > MATERIAL_LIMITS.outputBytes ||
      out.fragments.length >= MATERIAL_LIMITS.fragments
    )
      fail("material_output_limit");
    const start = out.text.length;
    out.text += text + "\n";
    out.fragments.push({
      id: `fragment-${out.fragments.length + 1}`,
      locator: { ...location, start, end: start + text.length },
    });
  };
  if (structured || ["txt", "md", "markdown", undefined].includes(extension)) {
    const decoded = decode(bytes);
    out.encoding = decoded.encoding;
    if (Buffer.byteLength(decoded.text) > MATERIAL_LIMITS.outputBytes)
      fail("material_output_limit");
    // Keep original newlines and offsets exactly; split spans without normalizing.
    out.text = decoded.text;
    const lines = decoded.text.matchAll(/[^\n]*(?:\n|$)/g);
    for (const match of lines) {
      if (!match[0]) continue;
      if (out.fragments.length >= MATERIAL_LIMITS.fragments)
        fail("material_output_limit");
      out.fragments.push({
        id: `fragment-${out.fragments.length + 1}`,
        locator: {
          kind: "text",
          start: match.index,
          end: match.index + match[0].length,
        },
      });
    }
  } else if (extension === "csv") {
    const decoded = decode(bytes);
    out.encoding = decoded.encoding;
    out.parser = "csv-parse/6.1.0+sestina/1";
    const rows: string[][] = parseCsv(decoded.text, {
      bom: true,
      skip_empty_lines: false,
      max_record_size: MATERIAL_LIMITS.outputBytes,
      relax_column_count: true,
    });
    rows.forEach((row, index) => {
      row.forEach((field, column) => {
        add(field, {
          kind: "csv",
          record: index + 1,
          field: String(column + 1),
        });
      });
    });
    out.gaps.push(
      "CSV record numbers include the first record; fields use 1-based column positions. Header semantics are not inferred.",
    );
  } else if (extension === "jsonl") {
    const decoded = decode(bytes);
    out.encoding = decoded.encoding;
    out.parser = "sestina-jsonl/1";
    decoded.text.split(/\r?\n/).forEach((line, index) => {
      if (!line.trim()) return;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        fail("material_invalid_format");
      }
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const [key, field] of Object.entries(value)) {
          if (key.length > 256 || !key.trim()) fail("material_invalid_format");
          add(typeof field === "string" ? field : JSON.stringify(field), {
            kind: "jsonl",
            record: index + 1,
            field: key,
          });
        }
      } else
        add(JSON.stringify(value), {
          kind: "jsonl",
          record: index + 1,
          field: "$",
        });
    });
  } else if (extension === "docx") {
    out.parser = "fflate/0.8.3+saxes/6.0.0+sestina-docx/1";
    out.encoding = "document";
    let expanded = 0,
      entries = 0;
    const archive = unzipSync(bytes, {
      filter: (entry) => {
        entries++;
        expanded += entry.originalSize;
        if (
          entries > 10000 ||
          expanded > MATERIAL_LIMITS.expandedBytes ||
          /(^|[\\/])\.\.([\\/]|$)|^[\\/]|^[A-Za-z]:/.test(entry.name)
        )
          fail("material_archive_limit");
        return entry.name === "word/document.xml";
      },
    });
    const body = archive["word/document.xml"];
    if (!body) fail("material_invalid_format");
    const xml = decode(body).text;
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) fail("material_invalid_format");
    const parser = new SaxesParser({ xmlns: true });
    let paragraph = 0,
      table = 0,
      row = 0,
      tableDepth = 0,
      paragraphDepth = 0,
      textDepth = 0,
      current = "";
    const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    parser.on("opentag", (tag) => {
      if (tag.uri !== word) {
        if (tag.local === "oMath" || tag.local === "oMathPara")
          out.gaps.push("Equations were not parsed.");
        return;
      }
      if (tag.local === "tbl") {
        table++;
        tableDepth++;
        row = 0;
      }
      if (tag.local === "tr") row++;
      if (tag.local === "p") {
        paragraph++;
        paragraphDepth++;
        current = "";
      }
      if (tag.local === "t" && paragraphDepth) textDepth++;
      if (tag.local === "tab" && paragraphDepth) current += "\t";
      if (["br", "cr"].includes(tag.local) && paragraphDepth) current += "\n";
      if (["drawing", "object", "altChunk"].includes(tag.local))
        out.gaps.push(
          "Embedded images, objects and linked content were not parsed.",
        );
    });
    parser.on("text", (text) => {
      if (textDepth) {
        current += text;
        if (current.length > MATERIAL_LIMITS.outputBytes)
          fail("material_output_limit");
      }
    });
    parser.on("closetag", (tag) => {
      if (tag.uri !== word) return;
      if (tag.local === "t" && textDepth) textDepth--;
      if (tag.local === "p") {
        add(current, {
          kind: "docx",
          paragraph,
          ...(tableDepth ? { table, row } : {}),
        });
        paragraphDepth--;
      }
      if (tag.local === "tbl") tableDepth--;
    });
    parser.write(xml).close();
    out.gaps.push(
      "DOCX body text only. Headers, footers, comments, tracked deletion text, layout and complex table relationships are not reconstructed.",
    );
  } else if (extension === "pdf") {
    out.parser = "pdfjs-dist/5.4.296+sestina-textlayer/1";
    out.encoding = "document";
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    // Supply the text parser in the same bounded worker. This avoids runtime
    // resolution of an absent worker asset in the packaged desktop application.
    const workerModule: unknown =
      // @ts-expect-error pdfjs-dist publishes this ESM worker without declarations; its own runtime consumes the exported worker handler.
      await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    Object.assign(globalThis, { pdfjsWorker: workerModule });
    const standardFontDataUrl = (
      workerData as { standardFontDataUrl?: string } | null
    )?.standardFontDataUrl;
    const task = pdfjs.getDocument({
      data: new Uint8Array(bytes),
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
      useWasm: false,
      useWorkerFetch: false,
      stopAtErrors: true,
      maxImageSize: 0,
      ...(standardFontDataUrl ? { standardFontDataUrl } : {}),
    });
    try {
      const pdf = await task.promise;
      if (pdf.numPages > MATERIAL_LIMITS.pages) fail("material_page_limit");
      const labels = await pdf.getPageLabels();
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        const page = await pdf.getPage(pageNumber),
          content = await page.getTextContent();
        const text = content.items
          .map((item) =>
            "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "",
          )
          .join("");
        add(text, {
          kind: "pdf",
          filePage: pageNumber,
          ...(labels?.[pageNumber - 1]
            ? { printedPage: labels[pageNumber - 1] }
            : {}),
        });
        if (!text.trim())
          out.gaps.push(
            `File page ${pageNumber}: no readable text layer; OCR was not run.`,
          );
        page.cleanup();
      }
    } finally {
      await task.destroy();
    }
    out.gaps.push(
      "PDF text layer only. Reading order, tables, equations and image content are not reconstructed; file pages and printed labels are separate.",
    );
  } else fail("material_format_unsupported");
  out.gaps = [...new Set(out.gaps)];
  if (out.gaps.length > 512) fail("material_output_limit");
  if (!out.text.trim()) {
    out.availability = "unparsed";
    out.gaps.push(
      "No readable text was obtained. This material has not been read in full.",
    );
  } else if (out.gaps.length) out.availability = "partial";
  return out;
}
if (parentPort) {
  const port = parentPort;
  const input = workerData as { name: string; bytes: Uint8Array; structuredValidation?: StructuredMaterialValidation };
  void parseMaterialBytes(input.name, new Uint8Array(input.bytes), input.structuredValidation).then(
    (result) => {
      port.postMessage({ ok: true, result });
    },
    (failure: unknown) => {
      const allowed = [
        "material_too_large",
        "material_output_limit",
        "material_page_limit",
        "material_archive_limit",
        "material_encoding_unsupported",
        "material_format_unsupported",
      ];
      port.postMessage({
        ok: false,
        code: allowed.includes(String((failure as { code?: string }).code))
          ? (failure as { code: string }).code
          : "material_invalid_format",
      });
    },
  );
}
