const manuscriptExportErrors = {
  revision_archive_missing: ["无法读取原返修包。请重新定位同一份 ZIP。", "Cannot read the original package. Locate the same ZIP again."],
  revision_archive_changed: ["该文件与历史记录不同，请重新定位原件。", "This file differs from the recorded archive. Locate the original."],
  revision_archive_invalid: ["返修包损坏，或实际文件与索引清单不符。", "The package is damaged or its contents differ from the manifests."],
  revision_index_invalid: ["无法识别该返修索引或版本。", "Unrecognized revision index or version."],
  revision_word_missing: ["这个返修包没有可续接的带批注 Word。", "No annotated Word document is available in this package."],
  revision_archive_expired: ["请重新选择并预览这份返修包。", "Select and preview the package again."],
  revision_history_unconfirmed: ["文件已写入，历史登记尚未确认。请先核对历史，必要时从原 ZIP 登记。", "File written. History registration is unconfirmed. Check history before importing the saved ZIP."],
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
  source_changed: ["返修组合的选择或依据已变化，请重新预览并确认。", "The revision selection or evidence changed. Preview and confirm the combination again."],
  destination_exists: ["所选位置已有文件，请使用新的文件名；原文件保持。", "A file already exists at this location. Choose a new filename; the existing file is retained."],
  revision_delivery_documents_required: ["返修组合须同时生成 DOCX 和 PDF，请重新读取并生成完整交付包。", "Revision delivery requires both DOCX and PDF. Reload and generate the complete package."],
  word_reply_author_required: ["请输入有效的 Word 答复署名，最多 128 个字符。", "Enter a valid Word reply author name, up to 128 characters."],
  word_reply_delivery_unavailable: ["没有可以写入 Word 的答复。可取消附上批注副本后生成返修包。", "There are no replies to write into Word. Clear the annotated copy option to prepare the revision package."],
  revision_delivery_matrix_mismatch: ["所选回复实际引用的矩阵与所选矩阵不一致，请重新选择对应版本。", "The reply references a different matrix. Select the corresponding adopted matrix version."],
  revision_delivery_manuscript_mismatch: ["所选稿件版本链或修改位置与这份回复的结构化依据不对应。", "The selected manuscript history or changed locations do not match this reply's structured evidence."],
  revision_delivery_report_mismatch: ["所选复现报告不在这份返修组合的实际引用范围内。", "The selected report is outside this revision delivery's cited scope."],
  receipt_mismatch: ["所选版本缺少相符的有效采纳回执，无法交付。", "The selected version has no matching valid adoption receipt and cannot be delivered."],
  receipt_missing: ["所选版本没有有效采纳回执，无法交付。", "The selected version has no valid adoption receipt and cannot be delivered."],
  opinion_binding_changed: ["意见范围或内容摘要与所选正式版本不一致，交付已阻止。", "The opinion scope or content digest differs from the selected adopted version. Delivery was blocked."],
  result_unproven: ["所选依据无法核验，交付已阻止。", "The selected evidence could not be verified. Delivery was blocked."],
  export_recovery_retained: ["保存期间目标再次变化，未能自动恢复。请先核对同一文件夹的 .sestina-handoff-*.recovery 文件和可能保留的 .backup 原件，再决定如何保存。", "The destination changed again. Check .sestina-handoff-*.recovery and any .backup original in the same folder before saving again."],
  export_backup_retained: ["导出未能核实。请先核对目标文件，原件备份保存在同一文件夹的 .sestina-handoff-*.backup 中。", "Export unverified. Check the destination first. The original is backed up in the same folder as .sestina-handoff-*.backup."],
  export_target_replaced: ["保存期间目标文件已变化或无法核实。请先检查现有文件，再换名导出。", "The destination changed or could not be verified. Check the file before saving under another name."],
  export_access_failed: ["无法完成保存。请关闭占用文件的应用，或换用有写入权限的文件夹和新文件名。", "Could not finish saving. Close any app using the file, or choose a new name in a writable folder."],
  export_storage_full: ["存储空间不足。请先检查目标文件，再释放空间或换到其他磁盘保存。", "Storage is full. Check the destination file, then free up space or save to another drive."],
  export_location_missing: ["保存位置不可用。请检查文件夹或移动磁盘，再选择保存位置。", "Save location unavailable. Check the folder or removable drive and choose a location again."],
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
