const manuscriptExportErrors = {
  export_in_progress: ["另一个导出正在处理，请稍后重试。", "Another export is in progress. Try again shortly."],
  export_cancelled: ["导出已取消，稿件没有改变。", "Export cancelled. The manuscript is unchanged."],
  export_preview_expired: ["导出预览已过期，请重新读取并生成。", "The export preview expired. Read the revision and prepare it again."],
  export_resource_limit: ["内容超过当前导出资源限制，未生成文件。", "The content exceeds the current export resource limit. No file was generated."],
  pdf_resource_missing: ["PDF 缺少必需资源，未生成文件。", "A required PDF resource is missing. No file was generated."],
  pdf_font_unavailable: ["PDF 所需字体不可用，未生成文件。", "A required PDF font is unavailable. No file was generated."],
  pdf_image_decode_failed: ["PDF 中的图形无法读取，未生成文件。", "A PDF figure could not be decoded. No file was generated."],
  pdf_resource_timeout: ["等待 PDF 字体或图形超时，未生成文件。", "Timed out waiting for a PDF font or figure. No file was generated."],
  pdf_print_timeout: ["PDF 排版超时，未生成文件。", "PDF layout timed out. No file was generated."],
  pdf_invalid_output: ["生成的 PDF 未通过格式核验。", "The generated PDF did not pass format verification."],
  pdf_layout_overflow: ["PDF 内容超出当前版面，未生成文件。", "PDF content exceeded the available page layout. No file was generated."],
  pdf_resource_failed: ["PDF 的必需资源加载失败，未生成文件。", "A required PDF resource failed to load. No file was generated."],
  print_failed: ["PDF 打印失败，未保存文件。", "PDF printing failed. No file was saved."],
  export_content_changed: ["选定稿件版本已变化，请重新读取后生成。", "The selected manuscript revision changed. Read it again before preparing the export."],
  destination_changed: ["保存目标已变化，原文件未替换。", "The save destination changed. The existing file was not replaced."],
} as const;

export type ManuscriptExportSafeErrorCode = keyof typeof manuscriptExportErrors;

export function manuscriptExportErrorMessage(error: unknown, en: boolean): string {
  const raw = error && typeof error === "object" && "code" in error
    ? String((error as { code?: unknown }).code)
    : error instanceof Error ? error.message : "";
  if (Object.hasOwn(manuscriptExportErrors, raw)) {
    const pair = manuscriptExportErrors[raw as ManuscriptExportSafeErrorCode];
    return pair[en ? 1 : 0];
  }
  return en ? "The export could not be completed. Your manuscript is unchanged." : "导出未完成，稿件没有改变。";
}
