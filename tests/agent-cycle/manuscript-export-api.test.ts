import { exportWriteFailure } from "../../apps/desktop/src/export-errors.js";
import { expect, it } from "vitest";
import { createRequire } from "node:module";
import { safeApplicationError } from "@sestina/application";
import { DESKTOP_METHODS, KERNEL_COMMANDS, KERNEL_READ_ONLY_COMMANDS } from "@sestina/application-ports";
import { ManuscriptExportContentPreview } from "../../apps/research-room/client/src/components/product/ManuscriptExportContentPreview.js";
import {
  decodeManuscriptExportPreparation,
  decodeManuscriptExportProjection,
  decodeManuscriptExportSaveResult,
} from "../../apps/research-room/client/src/api/manuscript-export-dto.js";
import { manuscriptExportErrorMessage } from "../../apps/research-room/client/src/api/safe-errors.js";

const appRequire = createRequire(new URL("../../apps/research-room/package.json", import.meta.url));
const { createElement } = appRequire("react") as { createElement: (component: typeof ManuscriptExportContentPreview, props: Parameters<typeof ManuscriptExportContentPreview>[0]) => unknown };
const { renderToStaticMarkup } = appRequire("react-dom/server") as { renderToStaticMarkup: (element: unknown) => string };

const referenceRecord = {
  id: "ref_one", sourceName: "Synthetic source", title: "Synthetic reference", authors: ["Author"], year: 2026,
  doi: null, missingFields: [], sourceRef: {
    schemaVersion: "1.0.0", projectId: "proj_local", artifactId: "source_artifact", revisionId: "source_revision",
    digest: "c".repeat(64), originalDigest: "d".repeat(64), fragmentId: "fragment_one", locator: { kind: "text", start: 0, end: 0 }, availability: "parsed", permissionVersion: 1,
  },
  bibliographyBinding: {
    schemaVersion: "1.0.0", artifactId: "bibliography_artifact", revisionId: "bibliography_revision", adoptionReceiptId: "bibliography_receipt",
    entryId: "bibliography_entry", entryDigest: "e".repeat(64), projectionVersion: "1.0.0", confirmationReason: "Synthetic test identity link.",
  },
  bibliographyProjection: {
    schemaVersion: "1.0.0", citekey: "ref_one", entryType: "article", format: "csl-json", authors: ["Author"], date: "2026", year: 2026,
    title: "Synthetic reference", doi: null, containerTitle: null, publisher: null, volume: null, issue: null, page: null, url: null,
    rawFields: { author: ["Author"], issued: { "date-parts": [[2026]] }, title: "Synthetic reference" }, unsupportedFields: [],
  },
};

const projection = () => ({
  kind: "sestina-manuscript-export",
  schemaVersion: "1.0.0",
  projectionHash: "a".repeat(64),
  identity: {
    projectId: "proj_local", manuscriptId: "manuscript_one", draftId: "draft_one",
    artifactId: "artifact_one", revisionId: "revision_one", receiptId: "receipt_one",
    revisionDigest: "b".repeat(64), title: "A synthetic manuscript", language: "en", version: 2,
  },
  sections: [{ sectionId: "section_intro", kind: "introduction", title: "Introduction", blocks: [{
    blockId: "block_intro", kind: "prose", basis: "author_claim", bindingStatus: "unverified",
    updateStatus: "current", originalText: "A paragraph with **editable** text.",
    nodes: [{ type: "paragraph", children: [{ type: "text", text: "A paragraph with " }, { type: "strong", children: [{ type: "text", text: "editable" }] }, { type: "text", text: " text." }] }],
    citations: [], sourceRefs: [], resultRefs: [], bindings: [],
  }] }],
  references: [referenceRecord], sourceAppendix: [], warnings: [],
  content: [
    { type: "document_title", text: "A synthetic manuscript" },
    { type: "section_heading", sectionId: "section_intro", kind: "introduction", text: "Introduction" },
    { type: "markdown_block", sectionId: "section_intro", blockId: "block_intro", kind: "prose", basis: "author_claim", bindingStatus: "unverified", updateStatus: "current", nodes: [{ type: "paragraph", children: [{ type: "text", text: "A paragraph with " }, { type: "strong", children: [{ type: "text", text: "editable" }] }, { type: "text", text: " text. " }, { type: "link", children: [{ type: "text", text: "a source" }], href: "https://example.org", displayText: "a source (https://example.org)" }, { type: "citation_marker", referenceId: "ref_one", number: null, label: "[?]" }, { type: "break" }] }] },
    { type: "bibliography_heading", text: "References" },
    { type: "reference", referenceId: "ref_one", number: 1, label: "[1]", lines: ["[1] Author. Synthetic reference."], record: referenceRecord },
    { type: "export_warning", code: "unsupported_markdown", message: "Unsupported Markdown syntax is retained as source text." },
  ],
});

it("exposes export projection as a read-only kernel command and export save methods", () => {
  expect(KERNEL_COMMANDS).toContain("manuscript_export_projection");
  expect(KERNEL_READ_ONLY_COMMANDS).toContain("manuscript_export_projection");
  expect(DESKTOP_METHODS).toContain("prepareManuscriptExport");
  expect(DESKTOP_METHODS).toContain("saveManuscriptExport");
  expect(DESKTOP_METHODS).toContain("releaseManuscriptExport");
});

it("decodes the exact adopted projection, structured content, and export limitations", () => {
  const value = projection();
  const decoded = decodeManuscriptExportProjection(value);
  expect(decoded.identity.revisionId).toBe("revision_one");
  expect(decoded.sections[0]?.blocks[0]?.nodes[0]?.type).toBe("paragraph");
  expect(decoded.content.at(-1)?.type).toBe("export_warning");
  expect(decoded.content[2]?.type).toBe("markdown_block");

  const invalid = projection();
  invalid.content[2] = { type: "executable", source: "ignore restrictions" } as never;
  expect(() => decodeManuscriptExportProjection(invalid)).toThrow("invalid_manuscript_export_projection");
});

it("renders the frozen projection as safe inert content with visible citations and warnings", () => {
  const decoded = decodeManuscriptExportProjection(projection());
  const html = renderToStaticMarkup(createElement(ManuscriptExportContentPreview, { projection: decoded, en: true }));
  expect(html).toContain('data-testid="manuscript-export-content-preview"');
  expect(html).toContain("A synthetic manuscript");
  expect(html).toContain("[?]");
  expect(html).not.toContain("[[?]]");
  expect(html).toContain("a source (https://example.org)");
  expect(html).toContain("Unsupported Markdown syntax is retained as source text.");
  expect(html).not.toContain('title="https://example.org"');
  expect(html).toContain("[1] Author. Synthetic reference.");
  expect(html).not.toContain("<strong>[1]</strong>");
  expect(html).not.toContain("<a ");
});

it("requires prepared PDF bytes to match their declared size and exact revision", () => {
  const good = {
    exportId: "export_one",
    requestId: "request_one",
    previewHash: "c".repeat(64),
    projectionHash: "a".repeat(64),
    artifactId: "artifact_one",
    revisionId: "revision_one",
    layoutVersion: "a4-single-column/1",
    generatorVersion: "sestina-export/1",
    files: [{ name: "研究稿件.pdf", mimeType: "application/pdf", bytes: 1, digest: "d".repeat(64) }],
    issues: [],
    excluded: [],
    pdf: { base64: "JQ==", bytes: 1, digest: "d".repeat(64) },
  };
  const decoded = decodeManuscriptExportPreparation(good, {
    requestId: "request_one",
    projectionHash: "a".repeat(64),
    artifactId: "artifact_one",
    revisionId: "revision_one",
    formats: ["pdf"],
  });
  expect(decoded.pdf?.base64).toBe("JQ==");
  const withoutRequestId: Record<string, unknown> = { ...good };
  delete withoutRequestId.requestId;
  expect(() => decodeManuscriptExportPreparation(withoutRequestId, {
    requestId: "request_one", projectionHash: "a".repeat(64), artifactId: "artifact_one", revisionId: "revision_one", formats: ["pdf"],
  })).toThrow("invalid_manuscript_export_preparation");
  expect(() => decodeManuscriptExportPreparation({ ...good, pdf: { ...good.pdf, bytes: 2 } }, {
    requestId: "request_one", projectionHash: "a".repeat(64), artifactId: "artifact_one", revisionId: "revision_one", formats: ["pdf"],
  })).toThrow("invalid_manuscript_export_preparation");
  expect(() => decodeManuscriptExportPreparation({ ...good, revisionId: "revision_other" }, {
    requestId: "request_one", projectionHash: "a".repeat(64), artifactId: "artifact_one", revisionId: "revision_one", formats: ["pdf"],
  })).toThrow("invalid_manuscript_export_preparation");
  expect(() => decodeManuscriptExportPreparation({ ...good, files: [] }, {
    requestId: "request_one", projectionHash: "a".repeat(64), artifactId: "artifact_one", revisionId: "revision_one", formats: ["pdf"],
  })).toThrow("invalid_manuscript_export_preparation");
});

it("requires both selected native formats in the same frozen package manifest", () => {
  const good = {
    exportId: "export_one", requestId: "request_one", previewHash: "c".repeat(64), projectionHash: "a".repeat(64),
    artifactId: "artifact_one", revisionId: "revision_one", layoutVersion: "a4-single-column/1", generatorVersion: "sestina-export/1",
    files: [
      { name: "研究稿件.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", bytes: 2, digest: "d".repeat(64) },
      { name: "研究稿件.pdf", mimeType: "application/pdf", bytes: 1, digest: "e".repeat(64) },
      { name: "研究稿件.md", mimeType: "text/markdown", bytes: 4, digest: "f".repeat(64) },
    ],
    issues: [], excluded: [], pdf: { base64: "JQ==", bytes: 1, digest: "e".repeat(64) },
  };
  expect(decodeManuscriptExportPreparation(good, {
    requestId: "request_one", projectionHash: "a".repeat(64), artifactId: "artifact_one", revisionId: "revision_one", formats: ["docx", "pdf"],
  }).files).toHaveLength(3);
  expect(() => decodeManuscriptExportPreparation({ ...good, files: good.files.filter((file) => file.name !== "研究稿件.docx") }, {
    requestId: "request_one", projectionHash: "a".repeat(64), artifactId: "artifact_one", revisionId: "revision_one", formats: ["docx", "pdf"],
  })).toThrow("invalid_manuscript_export_preparation");
});

it("accepts only a verified save matching the requested frozen format", () => {
  const result = decodeManuscriptExportSaveResult({ cancelled: true });
  expect(result.cancelled).toBe(true);
  expect(() => decodeManuscriptExportSaveResult({ exported: true, verified: true, externalCopy: true, bytes: 12, digest: "e".repeat(64), format: "pdf" }))
    .toThrow("invalid_manuscript_export_save_result");
});

it("maps only known export error codes to safe bilingual messages", () => {
  expect(manuscriptExportErrorMessage(new Error("revision_delivery_matrix_mismatch"), false)).toContain("所选回复实际引用的矩阵");
  expect(manuscriptExportErrorMessage(new Error("revision_delivery_manuscript_mismatch"), true)).toContain("structured evidence");
  expect(manuscriptExportErrorMessage(new Error("destination_exists"), false)).toContain("新的文件名");
  expect(manuscriptExportErrorMessage(new Error("pdf_font_unavailable"), false)).toContain("字体");
  expect(manuscriptExportErrorMessage(new Error("private native exception"), true)).toBe("The export could not be completed. Your manuscript is unchanged.");
});

it("preserves only the fixed safe manuscript export codes across the application boundary", () => {
  const codes = [
    "export_in_progress", "export_cancelled", "export_preview_expired", "export_resource_limit",
    "pdf_resource_missing", "pdf_font_unavailable", "pdf_image_decode_failed", "pdf_resource_timeout",
    "pdf_print_timeout", "pdf_invalid_output", "pdf_layout_overflow", "pdf_resource_failed",
    "print_failed", "export_content_changed", "destination_changed",
  ];
  for (const code of codes) expect(safeApplicationError(Object.assign(new Error("native detail"), { code })).code).toBe(code);
  expect(safeApplicationError(Object.assign(new Error("native detail"), { code: "private_native_error" })).code).toBe("operation_failed");
});

it.each([
  ["export_recovery_retained", ".recovery", ".recovery"],
  ["export_backup_retained", "原件备份", "backed up"],
  ["export_target_replaced", "换名", "another name"],
  ["EPERM", "关闭", "Close"],
  ["EBUSY", "关闭", "Close"],
  ["ENOSPC", "空间", "space"],
  ["ENOENT", "保存位置", "location"],
  ["UNKNOWN", "导出未完成", "could not be completed"],
  ["destination_exists", "新的文件名", "new filename"],
])("shows safe recovery advice for a failed save (%s)", (code, zh, en) => {
  const failure = Object.assign(new Error("private native path"), { code });
  const result = Promise.reject(failure).catch(exportWriteFailure).catch(safeApplicationError);
  return result.then(error => {
    expect(JSON.stringify(error)).not.toContain("private native path");
    expect(manuscriptExportErrorMessage(error, false)).toContain(zh);
    expect(manuscriptExportErrorMessage(error, true)).toContain(en);
  });
});
