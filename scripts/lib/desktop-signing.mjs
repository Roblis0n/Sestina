import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, basename } from "node:path";

export function queryWindowsSignature(file, { run = execFileSync, environment = process.env } = {}) {
  try {
    const windowsRoot = environment.SystemRoot || environment.WINDIR;
    if (!windowsRoot) throw Error("windows_root_missing");
    const shellRoot = join(windowsRoot, "System32", "WindowsPowerShell", "v1.0");
    const result = JSON.parse(run(join(shellRoot, "powershell.exe"), [
      "-NoProfile", "-NonInteractive", "-Command",
      "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $s=Get-AuthenticodeSignature -LiteralPath $env:SESTINA_SIGNATURE_TARGET; @{status=[string]$s.Status; signer=$s.SignerCertificate.Thumbprint} | ConvertTo-Json -Compress",
    ], {
      windowsHide: true,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30000,
      env: { ...environment, PSModulePath: join(shellRoot, "Modules"), SESTINA_SIGNATURE_TARGET: file },
    }));
    if (!["Valid", "NotSigned", "HashMismatch", "NotTrusted", "UnknownError", "NotSupportedFileFormat", "Incompatible"].includes(result.status))
      throw Error("signature_status_missing");
    return result;
  } catch {
    throw Error("windows_signature_probe_failed");
  }
}

export async function verifyDesktopEnvelope({
  target,
  output,
  artifacts,
  distribution,
  signing,
}) {
  const files = artifacts.filter((file) =>
    /\.(?:exe|dmg|AppImage)$/.test(file),
  );
  if (!files.length) throw Error("desktop_installer_missing");
  const records = [];
  for (const file of files) {
    const bytes = await readFile(file);
    records.push({
      name: basename(file),
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length,
    });
  }
  if (distribution.profile === "windows-manual") {
    if (target !== "win32" || process.platform !== target || process.arch !== "x64" ||
        files.length !== 1 || queryWindowsSignature(files[0]).status !== "NotSigned")
      throw Error("manual_windows_signature_mismatch");
    return { status: "unsigned_windows_manual", files: records };
  }
  if (distribution.profile !== "release")
    return { status: "unsigned_candidate", files: records };
  if (target !== process.platform)
    throw Error("signing_requires_native_target");
  if (target === "win32") {
    for (const file of [...files, join(output, "win-unpacked/Sestina.exe")]) {
      const result = queryWindowsSignature(file);
      if (
        result.status !== "Valid" ||
        result.signer?.toLowerCase() !== signing.thumbprint.toLowerCase()
      )
        throw Error("release_authenticode_invalid");
    }
    return {
      status: "authenticode_verified",
      signer: signing.thumbprint.toUpperCase(),
      files: records,
    };
  }
  if (target === "darwin") {
    const app = join(output, "mac-arm64/Sestina.app");
    const run = (command, args) =>
      execFileSync(command, args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app]);
    run("spctl", ["--assess", "--type", "execute", "--verbose=2", app]);
    run("xcrun", ["stapler", "validate", app]);
    for (const file of files) run("hdiutil", ["verify", file]);
    return {
      status: "signed_notarized_verified",
      signer: signing.identity,
      files: records,
    };
  }
  return {
    status: "checksum_provenance",
    policy:
      "AppImage provenance and checksums; Ed25519-signed update metadata required separately",
    files: records,
  };
}
