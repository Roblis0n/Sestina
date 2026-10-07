export interface WindowsPiManifestFile {
  path: string;
  size: number;
  sha256: string;
}

export interface WindowsPiManifest {
  files: WindowsPiManifestFile[];
}

export interface WindowsPiResourceMapping {
  from: string;
  to: string;
}

export function windowsPiExtraResources(
  runtimeRoot: string,
  runtimeManifest: WindowsPiManifest,
): WindowsPiResourceMapping[];
