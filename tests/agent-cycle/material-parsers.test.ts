import { it, expect } from "vitest";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { parseMaterialBytes } from "../../packages/core/src/material-parser.js";
const { zipSync, strToU8 } = createRequire(
  resolve("packages/core/package.json"),
)("fflate");
const text = (value: string) => Buffer.from(value);
it("W07 keeps decoded text offsets and CSV/JSONL record-field locations", async () => {
  const value = "一😀\r\n第二行";
  const plain = await parseMaterialBytes("sample.md", text(value));
  expect(plain.text).toBe(value);
  expect(plain.fragments[1]?.locator.start).toBe(5);
  const csv = await parseMaterialBytes(
    "sample.csv",
    text('id,quote\n1,"one\ncontinued"\n'),
  );
  const span = csv.fragments.find(
    (f) => f.locator.record === 2 && f.locator.field === "2",
  )!;
  expect(csv.text.slice(span.locator.start, span.locator.end)).toBe(
    "one\ncontinued",
  );
  const jsonl = await parseMaterialBytes(
    "sample.jsonl",
    text('{"正文":"first"}\n{"正文":"second"}\n'),
  );
  expect(jsonl.fragments[1]?.locator).toMatchObject({
    kind: "jsonl",
    record: 2,
    field: "正文",
  });
});
it("W07 parses DOCX paragraphs and tables without visiting external links or executing content", async () => {
  const xml =
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>First paragraph</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Table cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>';
  const bytes = zipSync({
    "word/document.xml": strToU8(xml),
    "word/_rels/document.xml.rels": strToU8(
      '<Relationship Target="https://127.0.0.1:1/private" TargetMode="External"/>',
    ),
  });
  const parsed = await parseMaterialBytes("sample.docx", bytes);
  expect(parsed.text).toBe("First paragraph\nTable cell\n");
  expect(parsed.fragments[1]?.locator).toMatchObject({
    kind: "docx",
    paragraph: 2,
    table: 1,
    row: 1,
  });
  expect(parsed.availability).toBe("partial");
  await expect(
    parseMaterialBytes(
      "bad.docx",
      zipSync({
        "../escaped": strToU8("bad"),
        "word/document.xml": strToU8(xml),
      }),
    ),
  ).rejects.toMatchObject({ code: "material_archive_limit" });
});
function syntheticPdf(contents: string) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${contents.length} >>\nstream\n${contents}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n",
    offsets = [0];
  for (const [i, o] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((n) => String(n).padStart(10, "0") + " 00000 n \n")
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return text(pdf);
}
it("W07 distinguishes a PDF file page from absent printed numbering and flags empty text layers", async () => {
  const parsed = await parseMaterialBytes(
    "sample.pdf",
    syntheticPdf("BT /F1 12 Tf 20 700 Td (Synthetic evidence) Tj ET"),
  );
  expect(parsed.text).toContain("Synthetic evidence");
  expect(parsed.fragments[0]?.locator).toMatchObject({
    kind: "pdf",
    filePage: 1,
  });
  expect(parsed.fragments[0]?.locator.printedPage).toBeUndefined();
  const empty = await parseMaterialBytes("scan.pdf", syntheticPdf(""));
  expect(empty.availability).toBe("unparsed");
  expect(empty.gaps.join()).toContain("OCR was not run");
});
it("W07 fails explicitly for unsupported encoding, format, and output size", async () => {
  await expect(
    parseMaterialBytes("sample.txt", new Uint8Array([0xff, 0x80])),
  ).rejects.toMatchObject({ code: "material_encoding_unsupported" });
  await expect(
    parseMaterialBytes("sample.ipynb", text('{"cells":[]}')),
  ).rejects.toMatchObject({ code: "material_format_unsupported" });
  await expect(
    parseMaterialBytes("large.txt", text("x".repeat(2 * 1024 * 1024 + 1))),
  ).rejects.toMatchObject({ code: "material_output_limit" });
});
