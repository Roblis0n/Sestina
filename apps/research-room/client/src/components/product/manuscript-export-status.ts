export type ManuscriptExportStatus = string | { kind: "prepared" };

export function manuscriptExportStatusText(status: ManuscriptExportStatus, en: boolean): string {
  if (typeof status === "string") return status;
  return en
    ? "DOCX/PDF bytes are frozen. Preview and save use this same generated result."
    : "DOCX／PDF 字节已冻结；预览与保存将使用同一生成结果。";
}
