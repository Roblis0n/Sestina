import { lstat, mkdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

// Several Windows suites set TEMP and TMP to this exact local directory.
// Their ordering must not depend on a previous application or team run.
export default async function prepareWindowsTestDirectory() {
  if (process.platform !== "win32") return;
  let parent = resolve(".");
  for (const part of [".tmp", "windows-execution", "tmp"]) {
    const path = join(parent, part);
    try {
      await mkdir(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const info = await lstat(path);
    if (!info.isDirectory() || info.isSymbolicLink() || (await realpath(path)) !== path)
      throw Error("windows_test_directory_not_plain");
    parent = path;
  }
}
