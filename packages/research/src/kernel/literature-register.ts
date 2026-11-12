import { agentFail, agentId } from "./agent.js";
import { kernelHash, kernelId, kernelInteger, kernelRecord, kernelSha, kernelText } from "./records.js";

export type RegisterOperation = "sync" | "rules" | "decide" | "link" | "unlink" | "prepare";
export type RegisterDecision = "include" | "exclude" | "pending" | "withdraw";
export type RegisterScope = "metadata" | "abstract" | "full_text" | "other";
export type RegisterPart = "abstract" | "full_text" | "appendix" | "other";
export type RegisterProvidedCoverage = "complete" | "partial" | "unknown";
export interface RegisterSource {
  artifactId: string; revisionId: string; receiptId: string; entryId: string; entryDigest: string;
  candidateId: string; batchDigest: string;
}
export interface RegisterLink {
  id: string; entryId: string; artifactId: string; revisionId: string; part: RegisterPart; providedCoverage: RegisterProvidedCoverage; reason: string;
  binding: RegisterSource; originalDigest: string; parsedDigest: string; permissionVersion: number;
  availability: "parsed" | "partial"; gaps: string[]; fragmentIds: string[];
}
export interface RegisterDecisionRecord {
  revision: number; entryId: string; decision: RegisterDecision; reason: string;
  scope: RegisterScope; rulesRevision: number; binding: RegisterSource;
  basisLinks: { linkId: string; artifactId: string; revisionId: string; parsedDigest: string; part: RegisterPart; providedCoverage: RegisterProvidedCoverage }[];
}
export interface RegisterRules { revision: number; question: string; rules: string }
export interface RegisterPreparation {
  id: string; revision: number; question: string; extractionGoal: string; entryIds: string[];
  rulesRevision: number; decisions: { entryId: string; revision: number }[];
  links: RegisterLink[];
  workflow: { schemaVersion: "1.0.0"; kind: "evidence_matrix"; revision: 1; config: {
    question: string; extractionGoal: string; materials: { artifactId: string; revisionId: string; providedScope: "abstract" | "excerpt" | "full_text" | "unknown" }[];
    screeningRunId: null; confirmed: true;
  } };
  materials: { artifactId: string; revisionId: string; fragmentIds: string[]; contentHash: string; permissionVersion: number; outbound: false }[];
  relations: { entryId: string; linkId: string; artifactId: string; revisionId: string; part: RegisterPart; providedCoverage: RegisterProvidedCoverage }[];
  missing: { entryId: string; reason: string }[];
}
export interface RegisterEvent {
  schemaVersion: "1.0.0"; projectId: string; sequence: number; requestId: string; inputHash: string;
  operation: RegisterOperation; input: Record<string, unknown>; payload: unknown; payloadHash: string;
  actorId: string; createdAt: string;
}
export interface RegisterEventRow { project_id: string; sequence: number; request_id: string; input_hash: string; data: string }

function source(value: unknown): asserts value is RegisterSource {
  const v = kernelRecord(value, ["artifactId", "revisionId", "receiptId", "entryId", "entryDigest", "candidateId", "batchDigest"]);
  kernelId(v.artifactId, "rart_"); kernelId(v.revisionId, "rrev_"); kernelId(v.receiptId, "rrcp_");
  agentId(v.entryId); agentId(v.candidateId); kernelSha(v.entryDigest); kernelSha(v.batchDigest);
}
function strings(value: unknown, maximum: number): asserts value is string[] {
  if (!Array.isArray(value) || value.length > maximum || new Set(value).size !== value.length) agentFail("invalid_record");
  value.forEach(agentId);
}
function link(value: unknown): asserts value is RegisterLink {
  const v = kernelRecord(value, ["id", "entryId", "artifactId", "revisionId", "part", "providedCoverage", "reason", "binding", "originalDigest", "parsedDigest", "permissionVersion", "availability", "gaps", "fragmentIds"]);
  agentId(v.id); agentId(v.entryId); kernelId(v.artifactId, "rart_"); kernelId(v.revisionId, "rrev_");
  if (!["abstract", "full_text", "appendix", "other"].includes(String(v.part))) agentFail("invalid_record");
  if (!["complete", "partial", "unknown"].includes(String(v.providedCoverage))) agentFail("invalid_record");
  kernelText(v.reason, 4096); source(v.binding); if (v.binding.entryId !== v.entryId) agentFail("relation_mismatch");
  kernelSha(v.originalDigest); kernelSha(v.parsedDigest); kernelInteger(v.permissionVersion, 1);
  if (v.availability !== "parsed" && v.availability !== "partial") agentFail("invalid_record");
  if (!Array.isArray(v.gaps) || v.gaps.length > 1000) agentFail("invalid_record");
  v.gaps.forEach((gap) => { kernelText(gap, 8192); }); strings(v.fragmentIds, 20000);
  if (!v.fragmentIds.length) agentFail("invalid_record");
}
function decision(value: unknown, sequence: number): asserts value is RegisterDecisionRecord {
  const v = kernelRecord(value, ["revision", "entryId", "decision", "reason", "scope", "rulesRevision", "binding", "basisLinks"]);
  if (v.revision !== sequence) agentFail("corrupt_state"); agentId(v.entryId); kernelText(v.reason, 4096);
  if (!["include", "exclude", "pending", "withdraw"].includes(String(v.decision)) || !["metadata", "abstract", "full_text", "other"].includes(String(v.scope))) agentFail("invalid_record");
  kernelInteger(v.rulesRevision, 1); source(v.binding); if (v.binding.entryId !== v.entryId) agentFail("relation_mismatch");
  if (!Array.isArray(v.basisLinks) || v.basisLinks.length > 100) agentFail("invalid_record");
  v.basisLinks.forEach((raw) => { const basis = kernelRecord(raw, ["linkId", "artifactId", "revisionId", "parsedDigest", "part", "providedCoverage"]); agentId(basis.linkId); kernelId(basis.artifactId, "rart_"); kernelId(basis.revisionId, "rrev_"); kernelSha(basis.parsedDigest); if (!["abstract", "full_text", "appendix", "other"].includes(String(basis.part)) || !["complete", "partial", "unknown"].includes(String(basis.providedCoverage))) agentFail("invalid_record"); });
  if ((v.scope === "metadata" || v.decision === "withdraw") && v.basisLinks.length) agentFail("invalid_record");
  if (v.scope !== "metadata" && v.decision !== "withdraw" && !v.basisLinks.length) agentFail("invalid_record");
}
function preparation(value: unknown, sequence: number): asserts value is RegisterPreparation {
  const v = kernelRecord(value, ["id", "revision", "question", "extractionGoal", "entryIds", "rulesRevision", "decisions", "links", "workflow", "materials", "relations", "missing"]);
  agentId(v.id); if (v.revision !== sequence) agentFail("corrupt_state"); kernelText(v.question, 8192); kernelText(v.extractionGoal, 8192);
  strings(v.entryIds, 5000); if (!v.entryIds.length) agentFail("invalid_record"); kernelInteger(v.rulesRevision, 1);
  if (!Array.isArray(v.decisions) || v.decisions.length !== v.entryIds.length) agentFail("invalid_record");
  v.decisions.forEach((raw) => { const d = kernelRecord(raw, ["entryId", "revision"]); agentId(d.entryId); kernelInteger(d.revision, 1); });
  if (!Array.isArray(v.links) || v.links.length > 10000) agentFail("invalid_record"); v.links.forEach(link);
  const w = kernelRecord(v.workflow, ["schemaVersion", "kind", "revision", "config"]), c = kernelRecord(w.config, ["question", "extractionGoal", "materials", "screeningRunId", "confirmed"]);
  if (w.schemaVersion !== "1.0.0" || w.kind !== "evidence_matrix" || w.revision !== 1 || c.question !== v.question || c.extractionGoal !== v.extractionGoal || c.screeningRunId !== null || c.confirmed !== true || !Array.isArray(c.materials) || c.materials.length > 100) agentFail("invalid_record");
  c.materials.forEach((raw) => { const m = kernelRecord(raw, ["artifactId", "revisionId", "providedScope"]); kernelId(m.artifactId, "rart_"); kernelId(m.revisionId, "rrev_"); if (!["abstract", "excerpt", "full_text", "unknown"].includes(String(m.providedScope))) agentFail("invalid_record"); });
  if (!Array.isArray(v.materials) || v.materials.length !== c.materials.length) agentFail("invalid_record");
  v.materials.forEach((raw) => { const m = kernelRecord(raw, ["artifactId", "revisionId", "fragmentIds", "contentHash", "permissionVersion", "outbound"]); kernelId(m.artifactId, "rart_"); kernelId(m.revisionId, "rrev_"); strings(m.fragmentIds, 20000); kernelSha(m.contentHash); kernelInteger(m.permissionVersion, 1); if (m.outbound !== false) agentFail("invalid_record"); });
  if (!Array.isArray(v.relations) || v.relations.length > 10000 || !Array.isArray(v.missing) || v.missing.length > 5000) agentFail("invalid_record");
  v.relations.forEach((raw) => { const r = kernelRecord(raw, ["entryId", "linkId", "artifactId", "revisionId", "part", "providedCoverage"]); agentId(r.entryId); agentId(r.linkId); kernelId(r.artifactId, "rart_"); kernelId(r.revisionId, "rrev_"); if (!["abstract", "full_text", "appendix", "other"].includes(String(r.part)) || !["complete", "partial", "unknown"].includes(String(r.providedCoverage))) agentFail("invalid_record"); });
  v.missing.forEach((raw) => { const m = kernelRecord(raw, ["entryId", "reason"]); agentId(m.entryId); kernelText(m.reason, 4096); });
}
export function parseLiteratureRegisterEvent(input: unknown, projectId: string): RegisterEvent {
  const v = kernelRecord(input, ["schemaVersion", "projectId", "sequence", "requestId", "inputHash", "operation", "input", "payload", "payloadHash", "actorId", "createdAt"]);
  if (v.schemaVersion !== "1.0.0" || v.projectId !== projectId) agentFail("corrupt_state"); kernelInteger(v.sequence, 1);
  agentId(v.requestId); agentId(v.actorId); kernelSha(v.inputHash); kernelSha(v.payloadHash);
  if (typeof v.createdAt !== "string" || !Number.isFinite(Date.parse(v.createdAt)) || new Date(v.createdAt).toISOString() !== v.createdAt) agentFail("invalid_record");
  const keys: Record<RegisterOperation, string[]> = {
    sync: ["operation", "requestId", "expectedRevision", "sources"], rules: ["operation", "requestId", "expectedRevision", "question", "rules"],
    decide: ["operation", "requestId", "expectedRevision", "entryId", "decision", "reason", "scope"],
    link: ["operation", "requestId", "expectedRevision", "entryId", "artifactId", "revisionId", "part", "providedCoverage", "reason"],
    unlink: ["operation", "requestId", "expectedRevision", "entryId", "linkId", "reason"],
    prepare: ["operation", "requestId", "expectedRevision", "entryIds", "extractionGoal"],
  };
  const operation = v.operation as RegisterOperation; if (!Object.hasOwn(keys, operation)) agentFail("invalid_record");
  const request = kernelRecord(v.input, keys[operation]);
  if (request.operation !== operation || request.requestId !== v.requestId || kernelHash(request) !== v.inputHash || kernelHash(v.payload) !== v.payloadHash || request.expectedRevision !== v.sequence - 1) agentFail("corrupt_state");
  if (operation === "sync") {
    const p = kernelRecord(v.payload, ["sources"]); if (!Array.isArray(p.sources) || !p.sources.length || p.sources.length > 100) agentFail("invalid_record");
    for (const raw of p.sources) { const s = kernelRecord(raw, ["artifactId", "revisionId", "receiptId", "candidateId", "batchDigest", "entries"]); kernelId(s.artifactId, "rart_"); kernelId(s.revisionId, "rrev_"); kernelId(s.receiptId, "rrcp_"); agentId(s.candidateId); kernelSha(s.batchDigest); if (!Array.isArray(s.entries) || s.entries.length > 5000) agentFail("invalid_record"); s.entries.forEach((rawEntry) => { const e = kernelRecord(rawEntry, ["entryId", "entryDigest"]); agentId(e.entryId); kernelSha(e.entryDigest); }); }
  } else if (operation === "rules") { const p = kernelRecord(v.payload, ["revision", "question", "rules"]); if (p.revision !== v.sequence) agentFail("corrupt_state"); kernelText(p.question, 8192); kernelText(p.rules, 8192); }
  else if (operation === "decide") decision(v.payload, v.sequence);
  else if (operation === "link") link(v.payload);
  else if (operation === "unlink") { const p = kernelRecord(v.payload, ["entryId", "linkId", "reason"]); agentId(p.entryId); agentId(p.linkId); kernelText(p.reason, 4096); }
  else preparation(v.payload, v.sequence);
  return v as unknown as RegisterEvent;
}
export function validateLiteratureRegisterEvents(rows: readonly RegisterEventRow[], projectId: string): RegisterEvent[] {
  const requests = new Set<string>();
  const events = rows.map((row, index) => {
    if (row.project_id !== projectId || row.sequence !== index + 1 || requests.has(row.request_id) || typeof row.data !== "string" || Buffer.byteLength(row.data) > 2_097_152) agentFail("corrupt_state");
    requests.add(row.request_id);
    let raw: unknown; try { raw = JSON.parse(row.data); } catch { return agentFail("corrupt_state"); }
    const event = parseLiteratureRegisterEvent(raw, projectId);
    if (event.sequence !== row.sequence || event.requestId !== row.request_id || event.inputHash !== row.input_hash) agentFail("corrupt_state");
    return event;
  });
  const sources = new Map<string, RegisterSource[]>(), latest = new Map<string, RegisterDecisionRecord>(), activeLinks = new Map<string, RegisterLink>();
  let rules: RegisterRules | null = null;
  for (const event of events) {
    const request = event.input;
    if (event.operation === "sync") {
      const payload = event.payload as { sources: { artifactId: string; revisionId: string; receiptId: string; candidateId: string; batchDigest: string; entries: { entryId: string; entryDigest: string }[] }[] };
      if (!Array.isArray(request.sources) || request.sources.length !== payload.sources.length) agentFail("corrupt_state");
      for (const [index, group] of payload.sources.entries()) {
        const inputRef = kernelRecord(request.sources[index], ["artifactId", "revisionId"]);
        if (inputRef.artifactId !== group.artifactId || inputRef.revisionId !== group.revisionId || new Set(group.entries.map((entry) => entry.entryId)).size !== group.entries.length) agentFail("corrupt_state");
        for (const entry of group.entries) {
          if (entry.entryId !== `bib_${entry.entryDigest}`) agentFail("corrupt_state");
          const ref: RegisterSource = { artifactId: group.artifactId, revisionId: group.revisionId, receiptId: group.receiptId, candidateId: group.candidateId, batchDigest: group.batchDigest, ...entry };
          const list = sources.get(entry.entryId) ?? [], old = list.find((s) => s.artifactId === ref.artifactId && s.revisionId === ref.revisionId);
          if (old && kernelHash(old) !== kernelHash(ref)) agentFail("corrupt_state");
          if (!old) list.push(ref); sources.set(entry.entryId, list);
        }
      }
    } else if (event.operation === "rules") {
      const next = event.payload as RegisterRules;
      if (next.question !== request.question || next.rules !== request.rules) agentFail("corrupt_state"); rules = next;
    } else if (event.operation === "decide") {
      const next = event.payload as RegisterDecisionRecord;
      if (next.rulesRevision !== rules?.revision || next.entryId !== request.entryId || next.decision !== request.decision || next.scope !== request.scope || next.reason !== request.reason || !sources.get(next.entryId)?.some((s) => kernelHash(s) === kernelHash(next.binding))) agentFail("corrupt_state");
      for (const basis of next.basisLinks) { const linked = activeLinks.get(basis.linkId); if (linked?.entryId !== next.entryId || linked.artifactId !== basis.artifactId || linked.revisionId !== basis.revisionId || linked.parsedDigest !== basis.parsedDigest || linked.part !== basis.part || linked.providedCoverage !== basis.providedCoverage || (next.scope === "other" ? !["appendix", "other"].includes(basis.part) : next.scope !== basis.part)) agentFail("corrupt_state"); }
      if (next.decision === "withdraw" && (!latest.get(next.entryId) || latest.get(next.entryId)?.decision === "withdraw")) agentFail("corrupt_state"); latest.set(next.entryId, next);
    } else if (event.operation === "link") {
      const next = event.payload as RegisterLink;
      if (next.entryId !== request.entryId || next.artifactId !== request.artifactId || next.revisionId !== request.revisionId || next.part !== request.part || next.providedCoverage !== request.providedCoverage || next.reason !== request.reason ||
        next.id !== `lrlnk_${kernelHash({ entryId: next.entryId, artifactId: next.artifactId, revisionId: next.revisionId, part: next.part }).slice(0, 32)}` || activeLinks.has(next.id) || !sources.get(next.entryId)?.some((s) => kernelHash(s) === kernelHash(next.binding))) agentFail("corrupt_state");
      activeLinks.set(next.id, next);
    } else if (event.operation === "unlink") {
      const value = event.payload as { entryId: string; linkId: string; reason: string }, old = activeLinks.get(value.linkId);
      if (value.entryId !== request.entryId || value.linkId !== request.linkId || value.reason !== request.reason || old?.entryId !== value.entryId) agentFail("corrupt_state"); activeLinks.delete(value.linkId);
    } else {
      const prep = event.payload as RegisterPreparation;
      if (prep.rulesRevision !== rules?.revision || prep.question !== rules.question || prep.extractionGoal !== request.extractionGoal || kernelHash(prep.entryIds) !== kernelHash(request.entryIds) || prep.id !== `lrprep_${kernelHash({ projectId, requestId: event.requestId }).slice(0, 32)}`) agentFail("corrupt_state");
      for (const [index, entryId] of prep.entryIds.entries()) {
        const d = latest.get(entryId), saved = prep.decisions[index];
        if (d?.decision !== "include" || d.rulesRevision !== rules.revision || saved?.entryId !== entryId || saved.revision !== d.revision) agentFail("corrupt_state");
      }
      for (const saved of prep.links) {
        const active = activeLinks.get(saved.id);
        if (!active || !prep.entryIds.includes(saved.entryId) || kernelHash(active) !== kernelHash(saved)) agentFail("corrupt_state");
      }
      if (new Set(prep.links.map((link) => link.id)).size !== prep.links.length || kernelHash(prep.relations) !== kernelHash(prep.links.map((link) => ({ entryId: link.entryId, linkId: link.id, artifactId: link.artifactId, revisionId: link.revisionId, part: link.part, providedCoverage: link.providedCoverage })))) agentFail("corrupt_state");
      const groups = new Map<string, RegisterLink[]>();
      for (const link of prep.links) { const key = `${link.artifactId}:${link.revisionId}`; groups.set(key, [...(groups.get(key) ?? []), link]); }
      const materials: RegisterPreparation["materials"] = [], declared: RegisterPreparation["workflow"]["config"]["materials"] = [];
      for (const group of groups.values()) {
        const first = group[0] ?? agentFail("corrupt_state"), parts = new Set(group.map((link) => link.part));
        if (group.some((link) => link.parsedDigest !== first.parsedDigest || link.permissionVersion !== first.permissionVersion || kernelHash(link.fragmentIds) !== kernelHash(first.fragmentIds))) agentFail("corrupt_state");
        const coverage = new Set(group.map((link) => link.providedCoverage));
        const providedScope = coverage.has("unknown") ? "unknown" : coverage.size === 1 && coverage.has("complete") && parts.size === 1 && parts.has("full_text") ? "full_text" : coverage.size === 1 && coverage.has("complete") && parts.size === 1 && parts.has("abstract") ? "abstract" : "excerpt";
        declared.push({ artifactId: first.artifactId, revisionId: first.revisionId, providedScope });
        materials.push({ artifactId: first.artifactId, revisionId: first.revisionId, fragmentIds: first.fragmentIds, contentHash: first.parsedDigest, permissionVersion: first.permissionVersion, outbound: false });
      }
      const missing = prep.entryIds.flatMap((entryId) => { const linked = prep.links.filter((link) => link.entryId === entryId); if (!linked.length) return [{ entryId, reason: "no_material_provided" }]; if (linked.some((link) => link.part === "full_text" && link.providedCoverage === "complete")) return []; return [{ entryId, reason: linked.some((link) => link.part === "full_text" && link.providedCoverage === "partial") ? "full_text_partially_provided" : linked.some((link) => link.part === "full_text" && link.providedCoverage === "unknown") ? "full_text_coverage_unknown" : "full_text_not_provided" }]; });
      if (kernelHash(materials) !== kernelHash(prep.materials) || kernelHash(declared) !== kernelHash(prep.workflow.config.materials) || kernelHash(missing) !== kernelHash(prep.missing)) agentFail("corrupt_state");
    }
  }
  return events;
}
