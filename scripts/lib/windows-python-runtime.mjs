import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

/** Selected CPython standard library only. Never copy site-packages, scripts,
 * user configuration, caches, installations or an ambient Python environment. */
export async function snapshotWindowsPython(source, destination) {
  source = resolve(source);
  destination = resolve(destination);
  const contains = (parent, child) => {
    const path = relative(parent, child);
    return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
  };
  if (contains(source, destination) || contains(destination, source))
    throw Error("python_runtime_source_destination_overlap");
  async function writeSnapshot(path, bytes) {
    if (!contains(destination, path) || resolve(path) === destination)
      throw Error("python_runtime_output_path_rejected");
    try {
      const previous = await lstat(path);
      if (!previous.isFile() || previous.isSymbolicLink())
        throw Error("python_runtime_output_type_rejected");
      // Detach only this generated path. Never overwrite a historical peer
      // through a hardlink retained by an earlier build or appearance probe.
      await unlink(path);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    await writeFile(path, bytes, { flag: "wx" });
  }
  const version = execFileSync(
    join(source, "python.exe"),
    ["-I", "-S", "--version"],
    {
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true,
      env: { SystemRoot: process.env.SystemRoot },
    },
  ).trim();
  if (version !== "Python 3.12.10")
    throw Error("windows_python_requires_3_12_10");
  const records = [];
  let total = 0;
  async function copy(from, to) {
    const info = await lstat(from);
    if (info.isSymbolicLink()) throw Error("python_runtime_link_rejected");
    if (info.isDirectory()) {
      await mkdir(to, { recursive: true });
      for (const name of (await readdir(from)).sort()) {
        if (
          [
            "site-packages",
            "__pycache__",
            "test",
            "tests",
            "idlelib",
            "tkinter",
          "ensurepip",
          "_tkinter.pyd", "tcl86t.dll", "tk86t.dll",
          ].includes(name)
        )
          continue;
        await copy(join(from, name), join(to, name));
      }
    } else {
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        (total += info.size) > 134217728 ||
        records.length >= 4096
      )
        throw Error("python_runtime_limit");
      const bytes = await readFile(from);
      await writeSnapshot(to, bytes);
      records.push({
        path: relative(destination, to).replaceAll("\\", "/"),
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
    }
  }
  await mkdir(destination, { recursive: true });
  for (const name of [
    "python.exe",
    "python312.dll",
    "python3.dll",
    "vcruntime140.dll",
    "vcruntime140_1.dll",
    "LICENSE.txt",
    "Lib",
    "DLLs",
  ])
    await copy(join(source, name), join(destination, name));
  const paths = ".\nLib\nDLLs\n";
  await writeSnapshot(join(destination, "python312._pth"), paths);
  records.push({
    path: "python312._pth",
    sha256: createHash("sha256").update(paths).digest("hex"),
  });
  const manifest = {
    runtime: "CPython",
    version: "3.12.10",
    dependencies: "standard_library_only",
    files: records,
  };
  await writeSnapshot(
    join(destination, "runtime-manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  return manifest;
}
