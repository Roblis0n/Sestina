import { expect, it } from "vitest";
import { validateManagedOutput } from "@sestina/research";

it.each([
  ["bad.bib", "@article{x,title={Unclosed}"],
  ["bad.bib", "@article{x,title={First},title={Silent overwrite}}"],
  ["bad.ris", "TY  - JOUR\nTI  - Valid start\nER  -\nUnframed remainder"],
  ["bad.ris", "TY  - JOUR\nER  -\nTY  - BOOK\nTI  - Missing final terminator"],
  ["bad.csv", 'id,title\n1,invalid"quote"'],
  ["bad.csv", 'id,title\n1,"closed"suffix'],
  ["bad.csv", "id,title\n1,one,unexpected"],
  ["bad.csv", "id,title\n1"],
] as const)(
  "S07 validates the complete %s output instead of format-looking prefixes",
  (name, text) => {
    expect(() => validateManagedOutput(name, text)).toThrow();
  },
);

it("S07 accepts RFC-style quoting, escaped quotes, embedded line breaks, Unicode and empty cells unchanged", () => {
  const text =
    'id,title,notes\r\n1,"标题, continued","line one\r\nline ""two"""\r\n2,,=1+1\r\n';
  expect(validateManagedOutput("结果.csv", text)).toEqual({
    format: "csv",
    bytes: Buffer.byteLength(text),
  });
  expect(() =>
    validateManagedOutput(
      "参考.bib",
      '@string{prefix="A "}\n@article{x,title=prefix#{Title}}',
    ),
  ).not.toThrow();
  expect(() =>
    validateManagedOutput(
      "参考.ris",
      "TY  - JOUR\nAU  - Doe, Jane\nAU  - Roe, John\nER  -",
    ),
  ).not.toThrow();
});

it("S07 bounds CSV rows and columns before a candidate is published", () => {
  expect(() =>
    validateManagedOutput("too-many-rows.csv", "item\n".repeat(20_001)),
  ).toThrow();
  expect(() =>
    validateManagedOutput(
      "too-many-columns.csv",
      Array(257).fill("field").join(","),
    ),
  ).toThrow();
});
