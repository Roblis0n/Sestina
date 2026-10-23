import { describe, expect, it } from "vitest";
import { manuscriptExportStatusText } from "../client/src/components/product/manuscript-export-status.js";

describe("manuscript export status", () => {
  it("localizes the prepared notice from the current language while retaining other status text", () => {
    const prepared = { kind: "prepared" } as const;

    expect(manuscriptExportStatusText(prepared, false)).toBe("DOCX／PDF 字节已冻结；预览与保存将使用同一生成结果。");
    expect(manuscriptExportStatusText(prepared, true)).toBe("DOCX/PDF bytes are frozen. Preview and save use this same generated result.");
    expect(manuscriptExportStatusText("已取消保存。", true)).toBe("已取消保存。");
  });
});
