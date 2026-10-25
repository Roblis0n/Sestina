import type { ExternalCommentDto } from "../../api/manuscript-external-dto.js";

type MappingStatus = ExternalCommentDto["mapping"]["status"];
type MappingField = ExternalCommentDto["mapping"]["field"];
export type OpinionStructuredEditableField = "text" | "figureCaption" | "figureAuthorExplanation" | "tableCell";

export function opinionDocxMappingStatusLabel(status: MappingStatus, en: boolean): string {
  const labels: Record<MappingStatus, [string, string]> = {
    confirmed_candidate: ["原文与结构匹配，待作者确认", "Text matches a structural target; author confirmation is required"],
    requires_confirmation: ["定位候选需核对", "Suggested location needs confirmation"],
    unsupported: ["批注范围暂不支持", "Comment range is not supported"],
    orphaned: ["定位锚点缺失", "Location anchor is missing"],
  };
  return labels[status][en ? 1 : 0];
}

export function opinionDocxFieldLabel(field: MappingField, en: boolean): string {
  const labels: Record<Exclude<MappingField, null>, [string, string]> = {
    text: ["作者正文", "Author text"],
    figureCaption: ["图注", "Figure caption"],
    figureAuthorExplanation: ["图形作者说明", "Figure author explanation"],
    tableCell: ["规则表格单元格", "Rule-table cell"],
  };
  return field ? labels[field][en ? 1 : 0] : en ? "Whole-manuscript opinion" : "全稿意见";
}

export function opinionDocxCellLocation(cell: { row: number; column: number }, en: boolean): string {
  const row = cell.row + 1, column = cell.column + 1;
  return en ? `Row ${row}, column ${column} (the header is row 1)` : `第 ${row} 行，第 ${column} 列（表头计入行号）`;
}

export function opinionStructuredFieldForBlock(blockKind: string, preferredField?: string): OpinionStructuredEditableField {
  if (blockKind === "table") return "tableCell";
  if (blockKind === "figure") return preferredField === "figureAuthorExplanation" ? "figureAuthorExplanation" : "figureCaption";
  return "text";
}
