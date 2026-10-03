/** Read and score explicit, bounded local records. Never executes their content. */
import { readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scoreRecord, compareRecords } from "./score.mjs";
const root = dirname(fileURLToPath(import.meta.url));
function json(path) {
  if (statSync(path).size > 1048576) throw new Error("record_too_large");
  return JSON.parse(readFileSync(path, "utf8"));
}
const manifest = json(join(root, "manifest.json")),
  golden = json(join(root, "golden.json")),
  args = process.argv.slice(2);
if (
  createHash("sha256")
    .update(readFileSync(join(root, "golden.json")))
    .digest("hex") !== manifest.goldenSha256
)
  throw new Error("golden_lock_mismatch");
let result;
if (args.length === 2 && args[0] === "--record")
  result = scoreRecord(json(args[1]), golden, manifest);
else if (args.length === 4 && args[0] === "--single" && args[2] === "--team")
  result = compareRecords(json(args[1]), json(args[3]), golden, manifest);
else
  throw new Error(
    "Usage: node researchbench/linux-continuation/evaluate.mjs --record <record.json> OR --single <single.json> --team <team.json>",
  );
process.stdout.write(JSON.stringify(result, null, 2) + "\n");
