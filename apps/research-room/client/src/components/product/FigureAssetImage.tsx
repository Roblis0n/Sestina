import { useEffect, useState } from "react";
import type { FigureAssetsDto } from "../../api/figure-dto.js";

function pngBytes(base64: string): Uint8Array {
  const decoded = atob(base64);
  const bytes = new Uint8Array(decoded.length);
  for (let index = 0; index < decoded.length; index++) bytes[index] = decoded.charCodeAt(index);
  return bytes;
}

function pngBuffer(base64: string): ArrayBuffer {
  const bytes = pngBytes(base64), buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

export function FigureAssetImage({
  assets,
  alt,
  format = "svg",
  unavailableLabel,
}: {
  assets?: FigureAssetsDto;
  alt: string;
  format?: "svg" | "png";
  unavailableLabel: string;
}) {
  const [url, setUrl] = useState("");
  const svgText = assets?.svg.text;
  const pngData = assets?.png.data;
  useEffect(() => {
    if (format === "svg" && svgText !== undefined) {
      const objectUrl = URL.createObjectURL(new Blob([svgText], { type: "image/svg+xml;charset=utf-8" }));
      setUrl(objectUrl);
      return () => { URL.revokeObjectURL(objectUrl); };
    }
    if (format === "png" && pngData !== undefined) {
      const objectUrl = URL.createObjectURL(new Blob([pngBuffer(pngData)], { type: "image/png" }));
      setUrl(objectUrl);
      return () => { URL.revokeObjectURL(objectUrl); };
    }
    setUrl("");
    return undefined;
  }, [format, svgText, pngData]);
  return url
    ? <img className="managed-figure-image" src={url} alt={alt} />
    : <p className="managed-figure-unavailable" role="status">{unavailableLabel}</p>;
}
