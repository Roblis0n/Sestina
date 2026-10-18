import { agentFail } from "@sestina/research";
import { kernelBytesHash } from "@sestina/research";
import { KernelMaterials } from "./kernel-materials.js";

/** An exact UTF-8 view of a registered, immutable TXT/Markdown revision. */
export function exactUtf8Material(
  materials: KernelMaterials,
  artifactId: string,
  revisionId: string,
) {
  const source = materials.read({ artifactId, revisionId });
  if (
    !/\.(txt|md|markdown)$/iu.test(source.material.name) ||
    source.material.encoding !== "utf-8" ||
    source.material.availability !== "parsed" ||
    source.material.parser !== "sestina-text/1"
  ) agentFail("revision_read_only_format");
  const bytes = materials.export({ artifactId, revisionId, part: "original" }).bytes;
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  if (!Buffer.from(text, "utf8").equals(bytes)) agentFail("revision_encoding_mismatch");
  const bom = text.startsWith("\ufeff") ? 1 : 0;
  if (text.slice(bom) !== source.text) agentFail("revision_parsed_original_mismatch");
  return { ...source, originalText: text, bom, bytes };
}

export interface ExactUtf8Patch {
  start: number;
  end: number;
  original: string;
  replacement: string;
  byteStart?: number;
  byteEnd?: number;
}

export function isExactUtf16Boundary(text: string, at: number) {
  return Number.isSafeInteger(at) && at >= 0 && at <= text.length && !(at > 0 && at < text.length &&
    /[\uD800-\uDBFF]/u.test(text[at - 1] ?? "") && /[\uDC00-\uDFFF]/u.test(text[at] ?? ""));
}

/** Applies validated UTF-16 ranges against the original UTF-8 bytes. */
export function applyExactUtf8Patches(originalText: string, bytes: Uint8Array, patches: readonly ExactUtf8Patch[]) {
  const selected = [...patches].sort((a, b) => a.start - b.start);
  let end = 0;
  const pieces: Buffer[] = [];
  for (const patch of selected) {
    if (!isExactUtf16Boundary(originalText, patch.start) || !isExactUtf16Boundary(originalText, patch.end) || patch.end <= patch.start)
      agentFail("revision_out_of_bounds");
    if (patch.start < end) agentFail("revision_overlap");
    if (originalText.slice(patch.start, patch.end) !== patch.original) agentFail("revision_original_mismatch");
    const byteStart = Buffer.byteLength(originalText.slice(0, patch.start));
    const byteEnd = Buffer.byteLength(originalText.slice(0, patch.end));
    if ((patch.byteStart !== undefined && patch.byteStart !== byteStart) ||
      (patch.byteEnd !== undefined && patch.byteEnd !== byteEnd)) agentFail("revision_original_mismatch");
    if (!patch.replacement.isWellFormed()) agentFail("revision_encoding_mismatch");
    pieces.push(Buffer.from(bytes).subarray(Buffer.byteLength(originalText.slice(0, end)), byteStart), Buffer.from(patch.replacement, "utf8"));
    end = patch.end;
  }
  pieces.push(Buffer.from(bytes).subarray(Buffer.byteLength(originalText.slice(0, end))));
  const afterBytes = Buffer.concat(pieces);
  const after = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(afterBytes);
  if (!Buffer.from(after, "utf8").equals(afterBytes)) agentFail("revision_encoding_mismatch");
  return { after, afterBytes, outputDigest: kernelBytesHash(after) };
}

const NUMBER = /[+-]?(?:\d+(?:\.\d+)?|\.\d+)%?/gu;
const SCOPE_MARKERS = /\b(?:significant|significantly|causal|cause|causes|caused|effect|effects|effective|prove|proves|proved|demonstrate|demonstrates|demonstrated|all|none|always|never|increase|decrease|improve|worsen|correlate|correlated|associated|association|sample|participants?|method|randomi[sz]ed|control(?:led)?|not|no|without)\b|没有|尚未|不|未|无|因果|导致|造成|证明|证实|显著|随机|样本|参与者|方法|全部|所有|必然|增加|降低|提高|下降|关联|相关|有效|效果/giu;
/** Expression-only edits cannot alter numeric claims, scope, method or sample language. */
export function assertExpressionOnly(before: string, after: string) {
  if (before.match(NUMBER)?.join("\0") !== after.match(NUMBER)?.join("\0") ||
    before.match(SCOPE_MARKERS)?.map((x) => x.toLocaleLowerCase()).join("\0") !== after.match(SCOPE_MARKERS)?.map((x) => x.toLocaleLowerCase()).join("\0"))
    agentFail("revision_semantic_scope_changed");
}
