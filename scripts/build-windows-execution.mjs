import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
export async function buildWindowsExecution(
  output = join(root, ".tmp/windows-execution"),
) {
  if (process.platform !== "win32" || process.arch !== "x64")
    throw Error("windows_build_requires_win32_x64");
  const framework = join(
    process.env.SystemRoot ?? "C:\\Windows",
    "Microsoft.NET/Framework64/v4.0.30319",
  );
  const sdk = execFileSync("dotnet", ["--list-sdks"], {
    encoding: "utf8",
    windowsHide: true,
  })
    .trim()
    .split(/\r?\n/)
    .at(-1)
    ?.match(/^(\S+) \[(.+)\]$/);
  if (!sdk) throw Error("windows_deterministic_compiler_missing");
  const compiler = join(sdk[2], sdk[1], "Roslyn/bincore/csc.dll");
  const source = join(
    root,
    "packages/application/native/windows-execution/Launcher.cs",
  );
  const executable = join(output, "sestina-windows-execution.exe");
  await mkdir(output, { recursive: true });
  execFileSync(
    "dotnet",
    [
      compiler,
      "/nologo",
      "/noconfig",
      "/nostdlib",
      "/deterministic",
      "/langversion:5",
      "/target:exe",
      "/platform:x64",
      "/optimize+",
      `/pathmap:${root}=/_/sestina`,
      ...["mscorlib", "System", "System.Core", "System.Web.Extensions"].map(
        (name) => `/reference:${join(framework, name + ".dll")}`,
      ),
      `/out:${executable}`,
      source,
    ],
    { windowsHide: true, stdio: "pipe" },
  );
  const identity = {
    profile: "windows-lpac-stdio-v1",
    compiler: `Roslyn/.NET-SDK-${sdk[1]}`,
    sourceSha256: createHash("sha256")
      .update(await readFile(source))
      .digest("hex"),
    sha256: createHash("sha256")
      .update(await readFile(executable))
      .digest("hex"),
  };
  await writeFile(
    join(output, "identity.json"),
    JSON.stringify(identity, null, 2) + "\n",
  );
  await copyFile(
    join(
      root,
      "packages/application/native/windows-execution/analysis-runner.py",
    ),
    join(output, "analysis-runner.py"),
  );
  await copyFile(join(root, "packages/application/native/windows-execution/pi-fetch.cjs"), join(output, "pi-fetch.cjs"));
  await copyFile(join(root, "packages/application/native/windows-execution/pi-managed.mjs"), join(output, "pi-managed.mjs"));
  return executable;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
)
  console.log(await buildWindowsExecution());
