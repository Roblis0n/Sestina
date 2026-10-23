import { createHash } from "node:crypto";
import { saveFrozenBytes } from "./manuscript-export.js";

/** Assets have already been generated and validated by the figure Kernel. */
export async function saveFrozenFigureAsset(target: string, bytes: Uint8Array, digest: string, revalidate: () => void | Promise<void>) {
  const verify = (actual: Uint8Array) => {
    if (actual.byteLength !== bytes.byteLength || actual.byteLength > 2_097_152 || createHash("sha256").update(actual).digest("hex") !== digest)
      throw Error("figure_asset_changed");
    return { bytes: actual.byteLength, digest };
  };
  verify(bytes);
  return saveFrozenBytes(target, bytes, revalidate, verify);
}
