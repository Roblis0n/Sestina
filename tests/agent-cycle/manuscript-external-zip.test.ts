import { expect, it } from "vitest";
import { zipSync } from "../../packages/core/node_modules/fflate/esm/index.mjs";
import { parseExternalManuscriptSnapshot } from "../../packages/core/src/manuscript-external-format.js";
import type { ManuscriptExportProjection } from "../../packages/core/src/manuscript-document-export.js";

const projection = { kind: "sestina-manuscript-export", sections: [] } as unknown as ManuscriptExportProjection;
const parse = (bytes: Uint8Array) => parseExternalManuscriptSnapshot({ bytes, format: "docx", projection });
function archive() {
  const bytes = zipSync({ "first.xml": Buffer.from("<root>One</root>"), "second.xml": Buffer.from("<root>Two</root>") }, { level: 0 });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), eocd = bytes.length - 22;
  return { bytes, view, eocd, central: view.getUint32(eocd + 16, true) };
}
it("rejects multi-disk and conflicting ZIP directory counts before extraction", () => {
  const { bytes, view, eocd, central } = archive();
  view.setUint16(eocd + 10, 1, true);
  view.setUint32(eocd + 12, 46 + view.getUint16(central + 28, true), true);
  expect(() => parse(bytes)).toThrow(/disk|entry counts/i);
  const other = archive(); other.view.setUint16(other.eocd + 4, 1, true);
  expect(() => parse(other.bytes)).toThrow(/disk/i);
});
it("rejects conflicting local ZIP methods and flags instead of trusting only the central directory", () => {
  const { bytes, view } = archive(); view.setUint16(8, 8, true);
  expect(() => parse(bytes)).toThrow(/local.*central|method/i);
  const other = archive(); other.view.setUint16(6, 1, true);
  expect(() => parse(other.bytes)).toThrow(/local.*central|flags/i);
});
it("verifies the actual extracted bytes against the ZIP CRC", () => {
  const { bytes, view, central } = archive();
  const crc = view.getUint32(central + 16, true) ^ 1;
  view.setUint32(central + 16, crc, true); view.setUint32(14, crc, true);
  expect(() => parse(bytes)).toThrow(/CRC/i);
});
it("rejects traversal paths and forged expansion sizes", () => {
  expect(() => parse(zipSync({ "../outside.xml": Buffer.from("<root/>") }))).toThrow(/unsafe.*path/i);
  const { bytes, view, central } = archive(); view.setUint32(central + 24, 128 * 1024 * 1024, true);
  expect(() => parse(bytes)).toThrow(/expansion|expanded/i);
});
