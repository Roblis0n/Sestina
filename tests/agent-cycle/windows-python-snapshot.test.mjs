import { test } from "node:test";
import { strict as assert } from "node:assert";
import { copyFile, link, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { snapshotWindowsPython } from "../../scripts/lib/windows-python-runtime.mjs";

test("desktop Python snapshot detaches generated hardlinks and preserves their historical peers", {
  skip: process.platform !== "win32" || !process.env.SESTINA_PYTHON_BUILD_SOURCE,
}, async () => {
  const source = resolve(process.env.SESTINA_PYTHON_BUILD_SOURCE);
  const area = await mkdtemp(join(tmpdir(), "sestina-python-snapshot-"));
  const output = join(area, "output"), historical = join(area, "historical");
  try {
    await assert.rejects(snapshotWindowsPython(source, source), /source_destination_overlap/);
    await mkdir(output);
    await mkdir(historical);
    await copyFile(join(source, "python.exe"), join(historical, "python.exe"));
    const preserved = new Map([
      ["python312._pth", "historical configuration\n"],
      ["runtime-manifest.json", "historical manifest\n"],
    ]);
    for (const [name, text] of preserved) await writeFile(join(historical, name), text);
    for (const name of ["python.exe", ...preserved.keys()])
      await link(join(historical, name), join(output, name));
    assert.equal((await lstat(join(output, "python.exe"))).nlink, 2);
    const manifest = await snapshotWindowsPython(source, output);
    for (const file of [...manifest.files, { path: "runtime-manifest.json" }])
      assert.equal((await lstat(join(output, file.path))).nlink, 1, file.path);
    for (const [name, text] of preserved)
      assert.equal(await readFile(join(historical, name), "utf8"), text);
    assert.deepEqual(await readFile(join(historical, "python.exe")), await readFile(join(source, "python.exe")));
  } finally {
    const cleanup = relative(resolve(tmpdir()), resolve(area));
    assert.ok(cleanup && cleanup !== ".." && !cleanup.startsWith(`..${sep}`) && !isAbsolute(cleanup));
    await rm(area, { recursive: true, force: true });
  }
});
