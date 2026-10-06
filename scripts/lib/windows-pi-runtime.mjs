import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Pi 0.99.1 / d86654abb8862e201933517d6f1fce9f88dd117f, MIT.
// packages/coding-agent/src/core/settings-manager.ts, FileSettingsStorage.
// LPAC makes the snapshot immutable. Read-only settings need no mutable lock;
// every attempted persistent write remains an explicit error. The upstream
// protocol, agent loop, providers and event serializers are unchanged.
export async function patchWindowsPi(directory) {
  const file = join(directory, "node_modules/@earendil-works/pi-coding-agent/dist/bundle/chunks/chunk-GUORCHFS.js");
  const originalSha256 = "b858ce2c4ddbfa1594142e39d7b6ebce328010e116c08db9663602cd26171425";
  const before = 'withLock(scope,fn){let path10=scope==="global"?this.globalSettingsPath:this.projectSettingsPath,dir=dirname4(path10),release2;';
  const after = before + 'if(process.env.SESTINA_PI_READONLY_SETTINGS==="1"){let current=existsSync2(path10)?readFileSync3(path10,"utf-8"):void 0;let next=fn(current);if(next!==void 0)throw new Error("sestina_settings_readonly");return;}';
  const source = await readFile(file, "utf8"), hash = value => createHash("sha256").update(value).digest("hex");
  if (source.includes(after)) {
    const original = source.replace(after, before);
    if (hash(original) !== originalSha256) throw Error("pi_patch_source_changed");
  } else {
    if (hash(source) !== originalSha256 || source.split(before).length !== 2) throw Error("pi_patch_source_changed");
    await writeFile(file, source.replace(before, after));
  }
  return { id: "sestina-readonly-settings-1", source: "Pi 0.99.1 FileSettingsStorage", originalSha256,
    sha256: hash(await readFile(file)) };
}
