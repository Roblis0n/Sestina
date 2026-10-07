export interface WindowsPiRuntimeFile {
  path: string;
  size: number;
  sha256: string;
}

export interface WindowsPiRuntimeManifest {
  schemaVersion: "1.0.0";
  piVersion: "0.99.1";
  nodeVersion: "24.13.0";
  piSourceCommit: string;
  piArchive: string;
  piIntegrity: string;
  nodeArchiveSha256: string;
  nodeSha256: string;
  dependencyLockSha256: string;
  identitySha256: string;
  patches: Array<{
    id: string;
    source: string;
    originalSha256: string;
    sha256: string;
  }>;
  packages: Array<{
    name: string;
    version: string;
    license: string | null;
    files: string[];
  }>;
  files: WindowsPiRuntimeFile[];
}

export function stageWindowsPiRuntime(
  runtimeRoot: string,
  destination: string,
): Promise<WindowsPiRuntimeManifest>;
export function isWindowsPiPrepared(runtimeRoot: string): Promise<boolean>;
