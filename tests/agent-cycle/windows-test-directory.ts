import { lstat, mkdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

// The cross-platform OLS suites also use this directory for shared fixtures.
// Provision it before any suite sets TEMP or TMP, even on Linux and macOS.
export default async function prepareWindowsTestDirectory() {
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
