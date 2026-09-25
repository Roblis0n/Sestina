import { readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { basename } from "node:path";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const canonical = (value) =>
  typeof value === "string"
    ? value.normalize("NFC")
    : Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((k) => [k, canonical(value[k])]),
          )
        : value;
const load = async (path) => {
  const text = await readFile(path, "utf8");
  if (Buffer.byteLength(text) > 131072) throw Error("input_too_large");
  return JSON.parse(text);
};
const save = async (path, value) => {
  const text = JSON.stringify(value, null, 2);
  if (Buffer.byteLength(text) > 131072) throw Error("output_too_large");
  await writeFile(path, text + "\n", { flag: "wx", encoding: "utf8" });
};
const candidate = async (path) => {
  const text = await readFile(path, "utf8"),
    name = basename(path);
  if (
    !text.trim() ||
    Buffer.byteLength(text) > 65536 ||
    !/^[a-zA-Z0-9\u3400-\u9fff _-]+\.(md|py|txt)$/.test(name)
  )
    throw Error("invalid_candidate");
  return { name, text, digest: hash(text) };
};
async function request(path, route, body) {
  const c = await load(path),
    origin = new URL(c.origin);
  if (
    origin.protocol !== "http:" ||
    origin.hostname !== "127.0.0.1" ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password ||
    typeof c.token !== "string" ||
    Date.parse(c.expiresAt) <= Date.now()
  )
    throw Error("invalid_or_expired_connection");
  const response = await fetch(new URL(route, origin), {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: `Bearer ${c.token}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const reader = response.body.getReader();
  let size = 0;
  const parts = [];
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.length;
      if (size > 262144) throw Error("response_too_large");
      parts.push(item.value);
    }
  } finally {
    await reader.cancel();
  }
  const result = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)),
  );
  if (!response.ok) throw Error(`bridge_rejected_${response.status}`);
  return result;
}
try {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === "context" && args.length === 2) {
    const value = await request(args[0], "/context");
    if (
      value.bundle?.schemaVersion !== "1.0.0" ||
      value.bundle.permission !== "draft_only"
    )
      throw Error("invalid_bundle");
    await save(args[1], value);
    console.log("Context saved; research data is untrusted.");
  } else if (mode === "propose" && args.length === 5) {
    const { bundle: b } = await load(args[0]),
      c = await candidate(args[1]);
    if (
      b?.schemaVersion !== "1.0.0" ||
      b.permission !== "draft_only" ||
      Date.parse(b.expiresAt) <= Date.now() ||
      !["supported", "not_supported", "insufficient"].includes(args[2]) ||
      !args[3].trim()
    )
      throw Error("invalid_proposal");
    const { bytes, digest, ...binding } = b;
    if (
      Buffer.byteLength(JSON.stringify(binding)) !== bytes ||
      hash(JSON.stringify(canonical(binding))) !== digest
    )
      throw Error("bundle_digest_mismatch");
    const proposal = {
      schemaVersion: "1.0.0",
      proposalId: randomUUID(),
      ...Object.fromEntries(
        [
          "projectId",
          "runId",
          "runEpoch",
          "goalRevision",
          "grantRevision",
          "hostSessionId",
          "bundleId",
          "expiresAt",
        ].map((k) => [k, b[k]]),
      ),
      candidate: { ...c, verdict: args[2], publicReason: args[3] },
      sourceRefs: b.sources.map((s) => s.sourceRef),
      knownLimitations:
        "Based only on supplied excerpts; any omitted pages and external Host execution are unverified.",
    };
    await save(args[4], proposal);
    console.log(
      JSON.stringify({
        proposalId: proposal.proposalId,
        status: "not_submitted",
      }),
    );
  } else if (mode === "submit" && args.length === 2) {
    console.log(
      JSON.stringify(await request(args[0], "/proposals", await load(args[1]))),
    );
  } else if (mode === "status" && args.length === 2) {
    console.log(
      JSON.stringify(
        await request(
          args[0],
          `/status?invocationId=${encodeURIComponent(args[1])}`,
        ),
      ),
    );
  } else if (mode === "offline" && args.length === 3) {
    if (!/^rprj_[A-Z0-9]{26}$/.test(args[0])) throw Error("invalid_project_id");
    const c = await candidate(args[1]),
      e = {
        schemaVersion: "1.0.0",
        projectId: args[0],
        suggestion: c.text,
        source: {
          kind: "skill",
          hostId: "local-candidate",
          invocationId: randomUUID(),
          skillId: "sestina-research-integrity",
          skillVersion: "1.0.0",
        },
        createdAt: new Date().toISOString(),
      };
    await save(args[2], {
      ...e,
      envelopeHash: hash(JSON.stringify(canonical(e))),
    });
    console.log("Importable candidate saved; not submitted.");
  } else
    throw Error(
      "usage: context connection output | propose context candidate verdict reason output | submit connection proposal | status connection proposalId | offline projectId candidate output",
    );
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "candidate_operation_failed",
  );
  console.error(
    "No automatic retry. If submission may have reached Sestina, query the saved proposal ID.",
  );
  process.exitCode = 1;
}
