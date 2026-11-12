import {
  agentFail, agentId, kernelHash, kernelId, kernelInteger, kernelRecord, kernelSha, kernelText,
  parseBibliographyEntry, projectBibliographyEntry, exportBibliography, parseKernelReceipt, parseKernelReview,
  validateLiteratureRegisterEvents, type RegisterEvent, type RegisterEventRow, type RegisterSource,
  type RegisterLink, type RegisterRules, type RegisterDecisionRecord, type RegisterPreparation,
  type BibliographyEntry, type BibliographyFormat, type AgentScope,
} from "@sestina/research";
import { withTransaction, type StorageDatabase } from "@sestina/storage";
import { KernelMaterials, withMaterialVerificationScope } from "./kernel-materials.js";
import { verifyBibliographyProvenance, type BibliographyQueryProvenance } from "./kernel-bibliography-provenance.js";

interface SourceGroup { artifactId: string; revisionId: string; receiptId: string; candidateId: string; batchDigest: string; entries: { entryId: string; entryDigest: string }[] }
type SourceState = RegisterSource & { state: "current" | "stale" | "unavailable"; queryProvenance: BibliographyQueryProvenance[] };
type LinkState = RegisterLink & { state: "current" | "stale" | "unavailable"; readState: "unread" };
interface RegisterRow { id: string; sources: RegisterSource[]; history: RegisterDecisionRecord[]; links: RegisterLink[]; linkHistory: { revision: number; action: "link" | "unlink"; linkId: string; reason: string; link?: RegisterLink }[] }

function pair(value: unknown) {
  const v = kernelRecord(value, ["artifactId", "revisionId"]);
  kernelId(v.artifactId, "rart_"); kernelId(v.revisionId, "rrev_");
  return { artifactId: v.artifactId, revisionId: v.revisionId };
}
const sourceKey = (source: Pick<RegisterSource, "artifactId" | "revisionId" | "entryId">) => `${source.artifactId}:${source.revisionId}:${source.entryId}`;
const linkKey = (link: Pick<RegisterLink, "artifactId" | "revisionId">) => `${link.artifactId}:${link.revisionId}`;
const exactSource = (source: RegisterSource): RegisterSource => ({ artifactId: source.artifactId, revisionId: source.revisionId, receiptId: source.receiptId, candidateId: source.candidateId, batchDigest: source.batchDigest, entryId: source.entryId, entryDigest: source.entryDigest });
const exactLink = (link: RegisterLink): RegisterLink => ({ id: link.id, entryId: link.entryId, artifactId: link.artifactId, revisionId: link.revisionId, part: link.part, providedCoverage: link.providedCoverage, reason: link.reason, binding: link.binding, originalDigest: link.originalDigest, parsedDigest: link.parsedDigest, permissionVersion: link.permissionVersion, availability: link.availability, gaps: link.gaps, fragmentIds: link.fragmentIds });
function validBundle(raw: unknown) {
  const b = kernelRecord(raw, ["schemaVersion", "entries", "addedIds", "conflicts", "inputDigest", "totalImported"]);
  if (b.schemaVersion !== "1.0.0" || !Array.isArray(b.entries) || b.entries.length > 5000 || !Array.isArray(b.addedIds) || !Array.isArray(b.conflicts)) agentFail("invalid_record");
  kernelSha(b.inputDigest); kernelInteger(b.totalImported, 0);
  if (b.totalImported > 5000) agentFail("invalid_record");
  const entries = b.entries.map(parseBibliographyEntry), ids = new Set(entries.map((entry) => entry.id));
  if (ids.size !== entries.length || new Set(b.addedIds).size !== b.addedIds.length || b.addedIds.some((id) => typeof id !== "string" || !ids.has(id))) agentFail("invalid_record");
  const conflicts: { kind: string; key: string; entryIds: string[] }[] = [];
  for (const [kind, field] of [["citekey_conflict", "citekey"], ["same_doi_distinct_record", "doi"]] as const) {
    const groups = new Map<string, string[]>();
    for (const entry of entries) { const key = entry[field]; if (key) groups.set(key, [...(groups.get(key) ?? []), entry.id]); }
    for (const [key, entryIds] of groups) if (entryIds.length > 1) conflicts.push({ kind, key, entryIds });
  }
  if (kernelHash(conflicts) !== kernelHash(b.conflicts)) agentFail("relation_mismatch");
  return entries;
}

/** Project-level author judgments; no agent Run or material is invented. */
export class KernelLiteratureRegister {
  private readonly materials: KernelMaterials;
  constructor(private readonly db: StorageDatabase, readonly projectId: string) { this.materials = new KernelMaterials(db, projectId); }
  private events() {
    const rows = this.db.all<RegisterEventRow>("SELECT project_id,sequence,request_id,input_hash,data FROM research_literature_register_events WHERE project_id=? ORDER BY sequence", this.projectId);
    return validateLiteratureRegisterEvents(rows, this.projectId);
  }
  private state(events = this.events()) {
    const rows = new Map<string, RegisterRow>(), preparations: RegisterPreparation[] = [], rulesHistory: RegisterRules[] = [];
    let rules: RegisterRules | null = null;
    for (const event of events) {
      if (event.operation === "sync") {
        const payload = event.payload as { sources: SourceGroup[] };
        for (const source of payload.sources) for (const entry of source.entries) {
          const row = rows.get(entry.entryId) ?? { id: entry.entryId, sources: [], history: [], links: [], linkHistory: [] };
          const ref = { artifactId: source.artifactId, revisionId: source.revisionId, receiptId: source.receiptId, candidateId: source.candidateId, batchDigest: source.batchDigest, ...entry };
          if (!row.sources.some((old) => sourceKey(old) === sourceKey(ref))) row.sources.push(ref);
          else if (!row.sources.some((old) => kernelHash(old) === kernelHash(ref))) agentFail("corrupt_state");
          rows.set(entry.entryId, row);
        }
      } else if (event.operation === "rules") { rules = event.payload as RegisterRules; rulesHistory.push(rules); }
      else if (event.operation === "decide") {
        const decision = event.payload as RegisterDecisionRecord, row = rows.get(decision.entryId) ?? agentFail("corrupt_state");
        if (!row.sources.some((s) => kernelHash(s) === kernelHash(decision.binding))) agentFail("corrupt_state"); row.history.push(decision);
      } else if (event.operation === "link") {
        const link = event.payload as RegisterLink, row = rows.get(link.entryId) ?? agentFail("corrupt_state");
        if (!row.sources.some((s) => kernelHash(s) === kernelHash(link.binding)) || row.links.some((l) => l.id === link.id)) agentFail("corrupt_state"); row.links.push(link);
        row.linkHistory.push({ revision: event.sequence, action: "link", linkId: link.id, reason: link.reason, link });
      } else if (event.operation === "unlink") {
        const unlink = event.payload as { entryId: string; linkId: string; reason: string }, row = rows.get(unlink.entryId) ?? agentFail("corrupt_state"), index = row.links.findIndex((l) => l.id === unlink.linkId);
        if (index < 0) agentFail("corrupt_state"); row.links.splice(index, 1);
        row.linkHistory.push({ revision: event.sequence, action: "unlink", linkId: unlink.linkId, reason: unlink.reason });
      } else preparations.push(event.payload as RegisterPreparation);
    }
    if (rows.size > 5000) agentFail("corrupt_state");
    return { revision: events.length, rules, rulesHistory, rows, preparations };
  }
  private receipt(artifactId: string, revisionId: string) {
    for (const row of this.db.all<{ data: string }>("SELECT data FROM research_transition_receipts WHERE project_id=?", this.projectId)) try {
      const receipt = parseKernelReceipt(JSON.parse(row.data));
      if (receipt.projectId !== this.projectId || !receipt.reviewId || !["register_material", "append_revision"].includes(receipt.effectKind) ||
        !receipt.resultingObjects.some((object) => object.kind === "artifact" && object.id === artifactId) || !receipt.resultingObjects.some((object) => object.kind === "revision" && object.id === revisionId)) continue;
      const reviewRow = this.db.get<{ data: string }>("SELECT data FROM research_reviews WHERE project_id=? AND review_id=?", this.projectId, receipt.reviewId);
      if (!reviewRow) continue; const review = parseKernelReview(JSON.parse(reviewRow.data));
      if (review.status === "committed" && review.terminalOutcome?.receiptId === receipt.id) return receipt.id;
    } catch { /* An unrelated invalid receipt cannot establish authority. */ }
    return agentFail("authority_required");
  }
  private bibliography(ref: { artifactId: string; revisionId: string }) {
    const read = this.materials.read(ref), raw = JSON.parse(read.text) as { inputDigest: string }, entries = validBundle(raw), receiptId = this.receipt(ref.artifactId, ref.revisionId);
    return { entries, receiptId, candidateId: read.material.candidateId, batchDigest: raw.inputDigest, hasAncestry: Boolean(read.material.derivedFromCandidateIds?.length), newerRevisionId: read.newerRevisionId };
  }
  sources(input: unknown) {
    kernelRecord(input, []);
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const bibliographies: { artifactId: string; revisionId: string; title: string; entryCount: number }[] = [], materials: { artifactId: string; revisionId: string; name: string; availability: string; gaps: readonly string[] }[] = [];
      for (const artifact of this.materials.list().artifacts) {
        if (artifact.tombstone || !artifact.activeRevisionId) continue;
        const ref = { artifactId: artifact.id, revisionId: artifact.activeRevisionId };
        try {
          const read = this.materials.read(ref);
          try { const bibliography = this.bibliography(ref); bibliographies.push({ ...ref, title: artifact.title, entryCount: bibliography.entries.length }); }
          catch { materials.push({ ...ref, name: read.material.name, availability: read.material.availability, gaps: read.material.gaps }); }
        } catch { /* Unavailable artifacts cannot be selected as new inputs. */ }
      }
      return { bibliographies, materials };
    });
  }
  private project() {
    const state = this.state(), cache = new Map<string, ReturnType<KernelLiteratureRegister["bibliography"]> | null>();
    const sourceView = (s: RegisterSource): { source: SourceState; entry: BibliographyEntry | null } => {
      const key = `${s.artifactId}:${s.revisionId}`;
      if (!cache.has(key)) { try { cache.set(key, this.bibliography({ artifactId: s.artifactId, revisionId: s.revisionId })); } catch { cache.set(key, null); } }
      const proof = cache.get(key), entry = proof?.entries.find((e) => e.id === s.entryId && e.contentDigest === s.entryDigest) ?? null;
      if (proof?.receiptId !== s.receiptId || proof.candidateId !== s.candidateId || proof.batchDigest !== s.batchDigest || !entry) return { source: { ...s, state: "unavailable", queryProvenance: [] }, entry: null };
      try {
        const queryProvenance = proof.hasAncestry ? verifyBibliographyProvenance(this.materials, { artifactId: s.artifactId, revisionId: s.revisionId }, entry) : [];
        return { source: { ...s, state: proof.newerRevisionId || queryProvenance.some((item) => item.state === "stale") ? "stale" : "current", queryProvenance }, entry };
      } catch { return { source: { ...s, state: "unavailable", queryProvenance: [] }, entry: null }; }
    };
    // A newer revision of the same adopted bibliography can prove that an
    // unchanged exact entry still exists; it never rewrites the old binding.
    const bindingState = (binding: RegisterSource, row: RegisterRow) => {
      const original = sourceView(binding).source;
      if (original.state !== "stale" || original.queryProvenance.some((item) => item.state === "stale")) return original.state;
      return row.sources.some((source) => source.artifactId === binding.artifactId && source.entryDigest === binding.entryDigest && source.entryId === binding.entryId && sourceView(source).source.state === "current") ? "current" : "stale";
    };
    const linkView = (l: RegisterLink, row: RegisterRow): LinkState => {
      try {
        const source = this.materials.read({ artifactId: l.artifactId, revisionId: l.revisionId });
        if (source.material.original.digest !== l.originalDigest || source.material.parsed.digest !== l.parsedDigest || source.material.privacyVersion !== l.permissionVersion || source.material.availability !== l.availability || kernelHash(source.material.gaps) !== kernelHash(l.gaps) || kernelHash(source.fragments.map((f) => f.id)) !== kernelHash(l.fragmentIds)) return { ...l, state: "unavailable", readState: "unread" };
        const binding = bindingState(l.binding, row);
        return { ...l, state: binding === "unavailable" ? "unavailable" : binding === "stale" || source.newerRevisionId ? "stale" : "current", readState: "unread" };
      } catch { return { ...l, state: "unavailable", readState: "unread" }; }
    };
    const all = [...state.rows.values()].map((row) => {
      const found = row.sources.map(sourceView), entry = found.find((item) => item.source.state === "current")?.entry ?? found.find((item) => item.entry)?.entry ?? null;
      const decision = row.history.at(-1) ?? null, links = row.links.map((link) => linkView(link, row));
      const decisionBindingState = decision ? bindingState(decision.binding, row) : null;
      const needsReview = Boolean(decision && decision.decision !== "withdraw" && (decision.rulesRevision !== state.rules?.revision || decisionBindingState !== "current" || decision.basisLinks.some((basis) => !links.some((link) => link.state === "current" && link.id === basis.linkId && link.artifactId === basis.artifactId && link.revisionId === basis.revisionId && link.parsedDigest === basis.parsedDigest && link.part === basis.part && link.providedCoverage === basis.providedCoverage))));
      return { id: row.id, entry, projection: entry ? projectBibliographyEntry(entry) : null, sources: found.map((v) => v.source), conflicts: [] as { kind: string; entryId: string }[], conflictCount: 0, decision, history: row.history, needsReview, links, linkHistory: row.linkHistory,
        materialStatus: links.some((l) => l.state === "current") ? "provided_unread" : links.some((l) => l.state === "stale") ? "needs_review" : links.length ? "unavailable" : "not_provided" };
    });
    for (const [kind, field] of [["same_doi_distinct_record", "doi"], ["citekey_conflict", "citekey"], ["same_title", "title"]] as const) {
      const groups = new Map<string, typeof all>();
      for (const row of all) { const key = row.entry?.[field]; if (key) groups.set(key, [...(groups.get(key) ?? []), row]); }
      for (const group of groups.values()) if (group.length > 1) for (const row of group) {
        row.conflictCount += group.length - 1;
        for (const other of group) { if (row.conflicts.length >= 50) break; if (other.id !== row.id) row.conflicts.push({ kind, entryId: other.id }); }
      }
    }
    const preparations = state.preparations.map((prep) => {
      const selected = prep.entryIds.map((id) => all.find((row) => row.id === id)),
        current = state.rules?.revision === prep.rulesRevision && selected.every((row, index) => row && row.decision?.decision === "include" && !row.needsReview && row.decision.revision === prep.decisions[index]?.revision) &&
          prep.links.every((link) => selected.some((row) => row?.links.some((currentLink) => currentLink.id === link.id && currentLink.state === "current" && kernelHash(link) === kernelHash(Object.fromEntries(Object.entries(currentLink).filter(([key]) => key !== "state" && key !== "readState")))))) &&
          selected.every((row) => row?.links.filter((l) => l.state === "current").every((l) => prep.links.some((old) => old.id === l.id)));
      const registerPreparation = { id: prep.id, revision: prep.revision, digest: kernelHash(prep) };
      const entrySummaries = prep.entryIds.map((entryId) => { const row = all.find((item) => item.id === entryId); return { entryId, title: row?.projection?.title ?? null, materialStatus: row?.materialStatus ?? "unavailable" }; });
      const materialSummaries = prep.materials.map((material) => {
        const link = selected.flatMap((row) => row?.links ?? []).find((item) => item.artifactId === material.artifactId && item.revisionId === material.revisionId);
        try { const read = this.materials.read({ artifactId: material.artifactId, revisionId: material.revisionId }); return { artifactId: material.artifactId, revisionId: material.revisionId, name: read.material.name, availability: read.material.availability, gaps: read.material.gaps, state: link?.state ?? "unavailable" }; }
        catch { return { artifactId: material.artifactId, revisionId: material.revisionId, name: null, availability: null, gaps: [], state: "unavailable" as const }; }
      });
      return { ...prep, workflow: { ...prep.workflow, config: { ...prep.workflow.config, registerPreparation } }, state: current ? "current" as const : "stale" as const, entrySummaries, materialSummaries };
    });
    return { ...state, all, preparations };
  }
  read(input: unknown) {
    const v = kernelRecord(input, ["offset", "limit"]), offset = v.offset ?? 0, limit = v.limit ?? 20;
    kernelInteger(offset, 0); kernelInteger(limit, 1); if (limit > 100) agentFail("invalid_record");
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const p = this.project();
      return { revision: p.revision, total: p.all.length, unprocessed: p.all.filter((row) => !row.decision || row.decision.decision === "pending" || row.decision.decision === "withdraw" || row.needsReview).length,
        offset, limit, rules: p.rules, rulesHistory: p.rulesHistory, entries: p.all.slice(offset, offset + limit), preparations: p.preparations };
    });
  }
  private plan(input: unknown) {
    const raw = kernelRecord(input, ["operation", "requestId", "expectedRevision", "sources", "question", "rules", "entryId", "decision", "scope", "reason", "artifactId", "revisionId", "part", "providedCoverage", "linkId", "entryIds", "extractionGoal", "previewHash"]);
    const request = Object.fromEntries(Object.entries(raw).filter(([key]) => key !== "previewHash"));
    const keys: Record<string, string[]> = {
      sync: ["operation", "requestId", "expectedRevision", "sources"], rules: ["operation", "requestId", "expectedRevision", "question", "rules"],
      decide: ["operation", "requestId", "expectedRevision", "entryId", "decision", "reason", "scope"], link: ["operation", "requestId", "expectedRevision", "entryId", "artifactId", "revisionId", "part", "providedCoverage", "reason"],
      unlink: ["operation", "requestId", "expectedRevision", "entryId", "linkId", "reason"], prepare: ["operation", "requestId", "expectedRevision", "entryIds", "extractionGoal"],
    };
    if (typeof request.operation !== "string" || !Object.hasOwn(keys, request.operation)) agentFail("invalid_record");
    kernelRecord(request, keys[request.operation] ?? []); agentId(request.requestId); kernelInteger(request.expectedRevision, 0);
    const current = this.project();
    if (request.expectedRevision !== current.revision) agentFail("stale_revision");
    const sequence = current.revision + 1, getRow = (id: unknown) => { agentId(id); return current.all.find((row) => row.id === id) ?? agentFail("relation_mismatch"); };
    let payload: unknown, changed = true;
    if (request.operation === "sync") {
      if (!Array.isArray(request.sources) || !request.sources.length || request.sources.length > 100) agentFail("invalid_record");
      const refs = request.sources.map(pair); if (new Set(refs.map((r) => `${r.artifactId}:${r.revisionId}`)).size !== refs.length) agentFail("invalid_record");
      const sources = refs.map((ref) => {
        const proof = this.bibliography(ref); if (proof.newerRevisionId) agentFail("stale_revision");
        if (proof.hasAncestry && proof.entries.some((entry) => verifyBibliographyProvenance(this.materials, ref, entry).some((item) => item.state === "stale"))) agentFail("source_changed");
        return { ...ref, receiptId: proof.receiptId, candidateId: proof.candidateId, batchDigest: proof.batchDigest, entries: proof.entries.map((entry) => ({ entryId: entry.id, entryDigest: entry.contentDigest })) };
      });
      const ids = new Set([...current.all.map((row) => row.id), ...sources.flatMap((source) => source.entries.map((entry) => entry.entryId))]);
      if (ids.size > 5000) agentFail("invalid_record"); payload = { sources };
      changed = sources.some((source) => source.entries.some((entry) => !current.rows.get(entry.entryId)?.sources.some((known) => sourceKey(known) === sourceKey({ ...source, ...entry }))));
    } else if (request.operation === "rules") {
      kernelText(request.question, 8192); kernelText(request.rules, 8192);
      payload = { revision: sequence, question: request.question, rules: request.rules };
      changed = current.rules?.question !== request.question || current.rules.rules !== request.rules;
    } else if (request.operation === "decide") {
      const row = getRow(request.entryId); kernelText(request.reason, 4096);
      if (!["include", "exclude", "pending", "withdraw"].includes(String(request.decision)) || !["metadata", "abstract", "full_text", "other"].includes(String(request.scope))) agentFail("invalid_record");
      const rules = current.rules ?? agentFail("authority_required");
      if (request.decision === "withdraw" && (!row.decision || row.decision.decision === "withdraw")) agentFail("relation_mismatch");
      const basis = request.decision === "withdraw" || request.scope === "metadata" ? [] : row.links.filter((link) => link.state === "current" && (request.scope === "other" ? ["other", "appendix"].includes(link.part) : link.part === request.scope));
      if (request.decision !== "withdraw" && request.scope !== "metadata" && !basis.length) agentFail("relation_mismatch");
      if (basis.length > 100) agentFail("invalid_record");
      const binding = (row.sources.find((s) => s.state === "current") ?? (request.decision === "withdraw" ? row.sources.find((s) => s.artifactId === row.decision?.binding.artifactId && s.revisionId === row.decision.binding.revisionId) : null)) ?? agentFail("source_missing");
      const exact = exactSource(binding);
      payload = { revision: sequence, entryId: row.id, decision: request.decision, reason: request.reason, scope: request.scope, rulesRevision: rules.revision, binding: exact,
        basisLinks: basis.map((link) => ({ linkId: link.id, artifactId: link.artifactId, revisionId: link.revisionId, parsedDigest: link.parsedDigest, part: link.part, providedCoverage: link.providedCoverage })) };
    } else if (request.operation === "link") {
      const row = getRow(request.entryId), ref = pair({ artifactId: request.artifactId, revisionId: request.revisionId }); kernelText(request.reason, 4096);
      if (!["abstract", "full_text", "appendix", "other"].includes(String(request.part))) agentFail("invalid_record");
      if (!["complete", "partial", "unknown"].includes(String(request.providedCoverage))) agentFail("invalid_record");
      const binding = row.sources.find((s) => s.state === "current") ?? agentFail("source_missing"), exact = exactSource(binding);
      const read = this.materials.read(ref);
      if (read.newerRevisionId || !["parsed", "partial"].includes(read.material.availability) || !read.text.length || !read.fragments.length) agentFail("material_unavailable");
      let isRecord = false;
      try {
        const record = JSON.parse(read.text) as Record<string, unknown>;
        try { validBundle(record); isRecord = true; } catch { /* An ordinary JSON document need not be a bibliography. */ }
        if (typeof record === "object" && (record.kind === "crossref_bibliography_selection" || record.kind === "bibliography_metadata_query" || (record.recipient === "https://api.crossref.org" && ["crossref", "crossmark"].includes(String(record.capability))))) isRecord = true;
      } catch { /* Ordinary text is allowed. */ }
      if (isRecord) agentFail("relation_mismatch");
      const id = `lrlnk_${kernelHash({ entryId: row.id, ...ref, part: request.part }).slice(0, 32)}`;
      const previous = row.links.find((link) => link.id === id);
      if (previous && (previous.reason !== request.reason || previous.providedCoverage !== request.providedCoverage)) agentFail("idempotency_conflict");
      changed = !previous;
      payload = { id, entryId: row.id, ...ref, part: request.part, providedCoverage: request.providedCoverage, reason: request.reason, binding: exact, originalDigest: read.material.original.digest,
        parsedDigest: read.material.parsed.digest, permissionVersion: read.material.privacyVersion, availability: read.material.availability, gaps: [...read.material.gaps], fragmentIds: read.fragments.map((fragment) => fragment.id) };
    } else if (request.operation === "unlink") {
      const row = getRow(request.entryId); agentId(request.linkId); kernelText(request.reason, 4096);
      if (!row.links.some((link) => link.id === request.linkId)) agentFail("relation_mismatch");
      payload = { entryId: row.id, linkId: request.linkId, reason: request.reason };
    } else {
      kernelText(request.extractionGoal, 8192);
      if (!Array.isArray(request.entryIds) || !request.entryIds.length || request.entryIds.length > 5000 || new Set(request.entryIds).size !== request.entryIds.length) agentFail("invalid_record");
      const rules = current.rules ?? agentFail("authority_required"), rows = request.entryIds.map(getRow);
      if (rows.some((row) => row.decision?.decision !== "include" || row.needsReview)) agentFail("authority_required");
      const links = rows.flatMap((row) => row.links.filter((link) => link.state === "current").map(exactLink));
      const groups = new Map<string, RegisterLink[]>(); for (const link of links) groups.set(linkKey(link), [...(groups.get(linkKey(link)) ?? []), link]);
      if (groups.size > 100 || new Set([...groups.values()].map((group) => group[0]?.artifactId)).size !== groups.size) agentFail("ambiguous_material_revision");
      const materialConfigs: RegisterPreparation["workflow"]["config"]["materials"] = [], materialScopes: RegisterPreparation["materials"] = [];
      for (const group of groups.values()) {
        const first = group[0] ?? agentFail("corrupt_state"), parts = new Set(group.map((link) => link.part));
        const coverage = new Set(group.map((link) => link.providedCoverage));
        const providedScope = coverage.has("unknown") ? "unknown" : coverage.size === 1 && coverage.has("complete") && parts.size === 1 && parts.has("full_text") ? "full_text" : coverage.size === 1 && coverage.has("complete") && parts.size === 1 && parts.has("abstract") ? "abstract" : "excerpt";
        materialConfigs.push({ artifactId: first.artifactId, revisionId: first.revisionId, providedScope });
        materialScopes.push({ artifactId: first.artifactId, revisionId: first.revisionId, fragmentIds: first.fragmentIds, contentHash: first.parsedDigest, permissionVersion: first.permissionVersion, outbound: false });
      }
      const missing = rows.flatMap((row) => {
        const linked = links.filter((link) => link.entryId === row.id);
        if (!linked.length) return [{ entryId: row.id, reason: "no_material_provided" }];
        if (linked.some((link) => link.part === "full_text" && link.providedCoverage === "complete")) return [];
        return [{ entryId: row.id, reason: linked.some((link) => link.part === "full_text" && link.providedCoverage === "partial") ? "full_text_partially_provided" : linked.some((link) => link.part === "full_text" && link.providedCoverage === "unknown") ? "full_text_coverage_unknown" : "full_text_not_provided" }];
      });
      payload = { id: `lrprep_${kernelHash({ projectId: this.projectId, requestId: request.requestId }).slice(0, 32)}`, revision: sequence, question: rules.question, extractionGoal: request.extractionGoal,
        entryIds: rows.map((row) => row.id), rulesRevision: rules.revision, decisions: rows.map((row) => ({ entryId: row.id, revision: (row.decision ?? agentFail("corrupt_state")).revision })), links,
        workflow: { schemaVersion: "1.0.0", kind: "evidence_matrix", revision: 1, config: { question: rules.question, extractionGoal: request.extractionGoal, materials: materialConfigs, screeningRunId: null, confirmed: true } },
        materials: materialScopes, relations: links.map((link) => ({ entryId: link.entryId, linkId: link.id, artifactId: link.artifactId, revisionId: link.revisionId, part: link.part, providedCoverage: link.providedCoverage })), missing };
    }
    const previewHash = kernelHash({ projectId: this.projectId, input: request, payload, changed });
    return { input: request, payload, changed, previewHash, revision: current.revision, summary: payload };
  }
  private verifyReplay(event: RegisterEvent) {
    const verifySource = (binding: RegisterSource) => {
      const proof = this.bibliography({ artifactId: binding.artifactId, revisionId: binding.revisionId });
      const entry = proof.entries.find((item) => item.id === binding.entryId && item.contentDigest === binding.entryDigest);
      if (proof.receiptId !== binding.receiptId || proof.candidateId !== binding.candidateId || proof.batchDigest !== binding.batchDigest || !entry) agentFail("source_changed");
      if (proof.hasAncestry && verifyBibliographyProvenance(this.materials, { artifactId: binding.artifactId, revisionId: binding.revisionId }, entry).some((item) => item.state === "stale")) agentFail("source_changed");
    };
    if (event.operation === "sync") {
      for (const source of (event.payload as { sources: SourceGroup[] }).sources) for (const entry of source.entries) verifySource({ ...source, ...entry });
    } else if (event.operation === "decide") {
      const decision = event.payload as RegisterDecisionRecord; if (decision.decision !== "withdraw") verifySource(decision.binding);
    } else if (event.operation === "link") {
      const link = event.payload as RegisterLink; verifySource(link.binding);
      const material = this.materials.read({ artifactId: link.artifactId, revisionId: link.revisionId });
      if (material.material.original.digest !== link.originalDigest || material.material.parsed.digest !== link.parsedDigest || material.material.privacyVersion !== link.permissionVersion) agentFail("source_changed");
    } else if (event.operation === "prepare") {
      const prepared = event.payload as RegisterPreparation, current = this.project().preparations.find((item) => item.id === prepared.id);
      if (current?.state !== "current") agentFail("source_changed");
    }
  }
  preview(input: unknown) {
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const value = input as { requestId?: unknown; previewHash?: unknown }, existing = typeof value.requestId === "string" ? this.events().find((event) => event.requestId === value.requestId) : undefined;
      if (existing) {
        const { previewHash: supplied, ...request } = kernelRecord(input, ["operation", "requestId", "expectedRevision", "sources", "question", "rules", "entryId", "decision", "scope", "reason", "artifactId", "revisionId", "part", "providedCoverage", "linkId", "entryIds", "extractionGoal", "previewHash"]);
        if (kernelHash(request) !== existing.inputHash) agentFail("idempotency_conflict");
        this.verifyReplay(existing);
        const previewHash = kernelHash({ projectId: this.projectId, input: existing.input, payload: existing.payload, changed: true });
        if (supplied !== undefined && supplied !== previewHash) agentFail("idempotency_conflict");
        return { input: existing.input, previewHash, revision: existing.sequence - 1, summary: existing.payload };
      }
      const result = this.plan(input), supplied = value.previewHash;
      if (supplied !== undefined && supplied !== result.previewHash) agentFail("stale_revision");
      return { input: result.input, previewHash: result.previewHash, revision: result.revision, summary: result.summary };
    });
  }
  mutate(input: unknown, actorId: string) {
    agentId(actorId); const v = kernelRecord(input, ["operation", "requestId", "expectedRevision", "sources", "question", "rules", "entryId", "decision", "scope", "reason", "artifactId", "revisionId", "part", "providedCoverage", "linkId", "entryIds", "extractionGoal", "previewHash"]);
    const { previewHash, ...request } = v; kernelSha(previewHash); agentId(request.requestId);
    return withTransaction(this.db, () => this.db.withKernelWrite("workflow", () => {
      const old = this.events().find((event) => event.requestId === request.requestId);
      if (old) {
        if (old.inputHash !== kernelHash(request) || kernelHash({ projectId: this.projectId, input: old.input, payload: old.payload, changed: true }) !== previewHash) agentFail("idempotency_conflict");
        this.verifyReplay(old);
        return this.read({});
      }
      const plan = this.plan(v); if (plan.previewHash !== previewHash) agentFail("stale_revision");
      if (!plan.changed) return this.read({});
      const event: RegisterEvent = { schemaVersion: "1.0.0", projectId: this.projectId, sequence: plan.revision + 1, requestId: String(request.requestId), inputHash: kernelHash(plan.input), operation: request.operation as RegisterEvent["operation"], input: plan.input,
        payload: plan.payload, payloadHash: kernelHash(plan.payload), actorId, createdAt: new Date().toISOString() };
      const data = JSON.stringify(event); if (Buffer.byteLength(data) > 2_097_152) agentFail("invalid_record");
      this.db.run("INSERT INTO research_literature_register_events(project_id,sequence,request_id,input_hash,data) VALUES(?,?,?,?,?)", this.projectId, event.sequence, event.requestId, event.inputHash, data);
      return this.read({});
    }));
  }
  private save(operation: string, input: unknown) {
    const request: Record<string, unknown> = { ...kernelRecord(input, ["requestId", "expectedRevision", "sources", "question", "rules", "entryId", "decision", "scope", "reason", "artifactId", "revisionId", "part", "providedCoverage", "linkId", "entryIds", "extractionGoal"]), operation };
    const old = this.events().find((event) => event.requestId === request.requestId);
    const previewHash = old ? kernelHash({ projectId: this.projectId, input: old.input, payload: old.payload, changed: true }) : this.preview(request).previewHash;
    return this.mutate({ ...request, previewHash }, "local-research-owner");
  }
  sync(input: unknown) { return this.save("sync", input); }
  rules(input: unknown) { return this.save("rules", input); }
  decide(input: unknown) { return this.save("decide", input); }
  link(input: unknown) { return this.save("link", input); }
  unlink(input: unknown) { return this.save("unlink", input); }
  prepare(input: unknown) { return this.save("prepare", input); }
  export(input: unknown) {
    const v = kernelRecord(input, ["entryIds", "format"]);
    if (!Array.isArray(v.entryIds) || !v.entryIds.length || v.entryIds.length > 5000 || new Set(v.entryIds).size !== v.entryIds.length || !["bibtex", "ris", "csl-json"].includes(String(v.format))) agentFail("invalid_record");
    const ids = v.entryIds as unknown[];
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const p = this.project(), rows = ids.map((id) => { agentId(id); return p.all.find((row) => row.id === id) ?? agentFail("relation_mismatch"); });
      const unavailable = rows.filter((row) => !row.entry || !row.sources.some((source) => source.state === "current")).map((row) => row.id);
      const entries = rows.flatMap((row) => row.entry && !unavailable.includes(row.id) ? [row.entry] : []);
      const format = v.format as BibliographyFormat, extension = format === "bibtex" ? "bib" : format === "ris" ? "ris" : "json";
      const derivedFromCandidateIds = [...new Set(rows.flatMap((row) => [
        ...row.sources.filter((source) => source.state !== "unavailable").map((source) => source.candidateId),
        ...row.links.filter((link) => link.state !== "unavailable").map((link) => this.materials.read({ artifactId: link.artifactId, revisionId: link.revisionId }).material.candidateId),
      ]))];
      const structured = { schemaVersion: "1.0.0", kind: "local_author_literature_register", projectId: this.projectId, rules: p.rules, rulesHistory: p.rulesHistory, entries: rows, unavailable };
      const labels: Record<string, string> = { include: "纳入", exclude: "排除", pending: "待定", withdraw: "撤回", metadata: "题名与元数据", abstract: "摘要", full_text: "正文", appendix: "附录", other: "其他部分", parsed: "已解析", partial: "部分", complete: "完整", unknown: "未知", current: "当前可用", stale: "来源已有新版本", unavailable: "不可用" };
      const readable = ["# 文献筛选与材料关联清单", "", `研究问题：${p.rules?.question ?? "未设置"}`, `筛选规则：${p.rules?.rules ?? "未设置"}`, `规则版本：${p.rules?.revision ?? "无"}`, "",
        "## 规则历史", ...p.rulesHistory.map((rule) => `- 版本 ${rule.revision}：${rule.question}；${rule.rules}`), "",
        ...rows.flatMap((row) => [`## ${row.projection?.title ?? "题名不可用"}`, `条目：${row.id}`, `决定：${labels[row.decision?.decision ?? ""] ?? "未处理"}；依据范围：${labels[row.decision?.scope ?? ""] ?? "未设置"}；需复核：${row.needsReview ? "是" : "否"}`,
          `决定历史：${row.history.map((d) => `规则版本 ${d.rulesRevision}：${labels[d.decision]}，${labels[d.scope]}，理由：${d.reason}`).join("；") || "无"}`,
          `书目来源：${row.sources.map((s) => `${s.artifactId}@${s.revisionId}（${labels[s.state]}，导入批次 ${s.batchDigest}）`).join("；") || "无"}`,
          `已提供材料：${row.links.map((l) => `${l.artifactId}@${l.revisionId}，提供部分：${labels[l.part]}；该部分提供范围：${labels[l.providedCoverage]}；来源：${labels[l.state]}；解析：${l.availability === "partial" ? "部分解析" : labels[l.availability]}；解析缺口：${l.gaps.join("、") || "未列出"}；阅读：未记录；关联理由：${l.reason}`).join("；") || "未提供"}`,
          `关联历史：${row.linkHistory.map((l) => `${l.action === "link" ? "建立" : "撤回"} ${l.linkId}，${l.reason}`).join("；") || "无"}`, ""])].join("\n");
      return { derivedFromCandidateIds, bibliography: { name: `references.${extension}`, text: entries.length ? exportBibliography(format, entries) : "", totalEntries: entries.length, unavailable },
        structured: { name: "文献筛选与材料关联.json", text: JSON.stringify(structured, null, 2) }, readable: { name: "文献筛选与材料关联.md", text: readable } };
    });
  }
  verifyPreparation(scope: AgentScope) {
    if (scope.workflow?.kind !== "evidence_matrix" || !scope.workflow.config.registerPreparation) return;
    const ref = kernelRecord(scope.workflow.config.registerPreparation, ["id", "revision", "digest"]); agentId(ref.id); kernelInteger(ref.revision, 1); kernelSha(ref.digest);
    const prep = this.project().preparations.find((item) => item.id === ref.id && item.revision === ref.revision) ?? agentFail("source_missing");
    const stored = this.state().preparations.find((item) => item.id === prep.id && item.revision === prep.revision) ?? agentFail("source_missing");
    if (prep.state !== "current" || kernelHash(stored) !== ref.digest || !prep.materials.length) agentFail("source_changed");
    if (kernelHash(scope.workflow.config) !== kernelHash(prep.workflow.config)) agentFail("relation_mismatch");
    const normalized = (materials: AgentScope["materials"]) => materials.map((item) => ({ artifactId: item.artifactId, revisionId: item.revisionId, fragmentIds: item.fragmentIds, contentHash: item.contentHash, permissionVersion: item.permissionVersion })).sort((a, b) => a.artifactId.localeCompare(b.artifactId));
    if (kernelHash(normalized(scope.materials)) !== kernelHash(normalized(prep.materials))) agentFail("relation_mismatch");
  }
}
