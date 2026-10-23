import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  FIGURE_FORMAT,
  FIGURE_RENDER_VERSION_V1,
  buildFigurePlotData,
  createFigureSpec,
  figurePreviewDigest,
  kernelHash,
  parseFigureDocument,
  parseResultsSourceProjection,
  renderFigureSvg,
  resultsSourceId,
  type FigureSettings,
} from "@sestina/research";
import { renderFigureAssets } from "../src/kernel-figures.js";

const sha = (letter: string) => letter.repeat(64);
const method = {
  schemaVersion: "1.0.0", id: "descriptive-statistics", version: "2.0.0",
  variables: { subject: "id", group: "arm", value: "score" },
  missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: {}, dictionary: { valueMeaning: "score", unit: "point", observationUnit: "participant", sampleUnit: "participant" } },
};
const ref = {
  schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "rprj_00000000000000000000000000000001",
  runId: "run_00000000000000000000000000000001", jobAttemptId: "attempt_00000000000000000000000000000001",
  ownerTaskId: "task", ownerAgentId: "coordinator", goalRevision: 1, grantRevision: 1,
  executionIdentity: sha("a"), manifestDigest: sha("b"), inputSnapshotDigest: sha("c"), methodDigest: kernelHash(method),
  input: { artifactId: "rart_00000000000000000000000000000001", revisionId: "rrev_00000000000000000000000000000001", digest: sha("e"), originalDigest: sha("f"), parser: "sestina-json/1" },
  output: { candidateId: "mat_00000000000000000000000000000001", name: "statistics.json", digest: sha("1"), bytes: 128 },
};
const source = parseResultsSourceProjection({
  sourceId: resultsSourceId(ref), ref, status: "completed", method, dataDictionary: { score: "score" },
  statistics: {
    schemaVersion: "1.0.0", methodVersion: "2.0.0", inputRows: 2, uniqueRows: 2, duplicateRows: 0,
    missingValueRows: 0, nonmissingRows: 2, sum: 3, mean: 1.5, minimum: 1, maximum: 2, median: 1.5,
    sampleStandardDeviation: Math.SQRT1_2, undefinedMetrics: {},
    groups: [{ group: "A", uniqueRows: 2, nonmissingRows: 2, missingValueRows: 0, sum: 3, mean: 1.5, minimum: 1, maximum: 2, median: 1.5, sampleStandardDeviation: Math.SQRT1_2, undefinedMetrics: {} }],
    processedRows: 2, unprocessedRows: 0,
  },
  preparationCommitment: { version: "1.0.0", confirmationDigest: sha("2"), sourceDigest: sha("e"), snapshotDigest: sha("3") },
  coverage: { inputRows: 2, processedRows: 2, unprocessedRows: 0 }, notes: [],
});
const settings: FigureSettings = {
  sourceId: source.sourceId, metric: "mean", groups: [{ identity: { kind: "value", value: "A" }, label: "A 组" }],
  showSampleStandardDeviation: true, precision: 2, title: "Mean score", caption: "Descriptive results.",
  altText: "The observed mean and one sample standard deviation.", authorExplanation: "User-authored description.",
};

function corruptPngChunk(pngData: string) {
  const bytes = Buffer.from(pngData, "base64");
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset), type = bytes.toString("ascii", offset + 4, offset + 8);
    if (type === "IDAT" && length > 0) {
      bytes[offset + 8] = (bytes[offset + 8] ?? 0) ^ 0x01;
      let crc = 0xffffffff;
      for (const byte of bytes.subarray(offset + 4, offset + 8 + length)) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
      }
      bytes.writeUInt32BE((crc ^ 0xffffffff) >>> 0, offset + 8 + length);
      break;
    }
    offset += 12 + length;
  }
  return bytes;
}

describe("figure renderer and frozen assets", () => {
  it("rasterizes the saved SVG deterministically at the same layout size and validates frozen bytes", async () => {
    const spec = createFigureSpec(source, settings), plotData = buildFigurePlotData(source, settings), assets = await renderFigureAssets(plotData), repeated = await renderFigureAssets(plotData);
    expect(repeated.svg.text).toBe(assets.svg.text);
    expect(repeated.png.data).toBe(assets.png.data);
    expect(assets.fontFamily).toBeTruthy();
    expect(assets.svg.text).toContain(`font-family="${assets.fontFamily}"`);
    expect(assets.png.width).toBe(plotData.layout.width);
    expect(assets.png.height).toBe(plotData.layout.height);
    expect(Buffer.from(assets.png.data, "base64").subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");

    const previewHash = figurePreviewDigest(spec, plotData, assets.renderVersion, { svg: assets.svg.digest, png: assets.png.digest });
    const document = parseFigureDocument({
      format: FIGURE_FORMAT, schemaVersion: "1.0.0", projectId: source.ref.projectId,
      figureId: `rfig_${"a".repeat(32)}`, draftId: "fd_test", parentDraftId: null, version: 1,
      spec, plotData, assets, previewHash,
    }, source.ref.projectId);
    expect(document.assets.png.digest).toBe(assets.png.digest);

    const corruptedPng = corruptPngChunk(assets.png.data), corruptedDigest = createHash("sha256").update(corruptedPng).digest("hex"), corruptedAssets = {
      ...assets, png: { ...assets.png, data: corruptedPng.toString("base64"), digest: corruptedDigest },
    }, corruptedPreviewHash = figurePreviewDigest(spec, plotData, assets.renderVersion, { svg: assets.svg.digest, png: corruptedDigest });
    expect(() => parseFigureDocument({ ...document, assets: corruptedAssets, previewHash: corruptedPreviewHash }, source.ref.projectId)).toThrow();
  });

  it("accepts safe user-visible text that resembles SVG attribute syntax", async () => {
    const textSettings = { ...settings, title: "condition=A onload=summary", caption: "Read `href=source` as ordinary copy." },
      spec = createFigureSpec(source, textSettings), plotData = buildFigurePlotData(source, textSettings), assets = await renderFigureAssets(plotData),
      previewHash = figurePreviewDigest(spec, plotData, assets.renderVersion, { svg: assets.svg.digest, png: assets.png.digest });
    const document = parseFigureDocument({
      format: FIGURE_FORMAT, schemaVersion: "1.0.0", projectId: source.ref.projectId,
      figureId: `rfig_${"b".repeat(32)}`, draftId: "fd_text", parentDraftId: null, version: 1,
      spec, plotData, assets, previewHash,
    }, source.ref.projectId);
    expect(document.spec.title).toBe(textSettings.title);
    expect(document.assets.svg.text).toContain("condition=A onload=summary");
    expect(document.assets.svg.text).toContain("href=source");
  });

  it("verifies historical v1 SVG bytes with the original style renderer", async () => {
    const spec = createFigureSpec(source, settings), plotData = buildFigurePlotData(source, settings), currentAssets = await renderFigureAssets(plotData),
      svgText = renderFigureSvg(plotData, FIGURE_RENDER_VERSION_V1), svgBytes = Buffer.byteLength(svgText), svgDigest = createHash("sha256").update(svgText).digest("hex"),
      assets = { renderVersion: FIGURE_RENDER_VERSION_V1, svg: { mediaType: "image/svg+xml" as const, encoding: "utf-8" as const, text: svgText, bytes: svgBytes, digest: svgDigest }, png: currentAssets.png },
      previewHash = figurePreviewDigest(spec, plotData, FIGURE_RENDER_VERSION_V1, { svg: svgDigest, png: assets.png.digest });
    const document = parseFigureDocument({
      format: FIGURE_FORMAT, schemaVersion: "1.0.0", projectId: source.ref.projectId,
      figureId: `rfig_${"c".repeat(32)}`, draftId: "fd_v1", parentDraftId: null, version: 1,
      spec, plotData, assets, previewHash,
    }, source.ref.projectId);
    expect(document.assets.renderVersion).toBe(FIGURE_RENDER_VERSION_V1);
    expect(document.assets.svg.text).toContain("<style>text{font-family:'Segoe UI'");
  });
});
