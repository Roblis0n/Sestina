import {
  agentFail, agentId, AgentFault, KernelFault, kernelHash, kernelBytesHash, kernelInteger, kernelRecord, kernelSha, kernelText,
  EVIDENCE_FIELDS, parseAuthorPreparationRef, parseBibliographyEntry, projectBibliographyEntry,
  parseKernelReceipt, parseKernelReview, validateAuthorMatrixEvents, validateLiteratureRegisterEvents,
  type AgentMaterialScope, type AuthorMatrixCitation, type AuthorMatrixDocument, type AuthorMatrixEvent,
  type AuthorMatrixEventRow, type AuthorMatrixRow, type AuthorPreparationRef, type AuthorPreparationSnapshot,
  type AuthorFieldState, type AuthorCitationField, type EvidenceFields, type ManagedMaterial, type MaterialSourceRef,
  type RegisterDecisionRecord, type RegisterEventRow, type RegisterLink, type RegisterPreparation, type RegisterRules,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelMaterials, withMaterialVerificationScope } from "./kernel-materials.js";
import { KernelLiteratureRegister } from "./kernel-literature-register.js";
import { sourceKey } from "./kernel-workflows.js";

const matrixIdentity = (projectId: string, prep: AuthorPreparationRef) => `am_${kernelHash({ projectId, preparation: prep }).slice(0, 32)}`;
const draftIdentity = (matrixId: string, requestId: string) => `amd_${kernelHash({ matrixId, requestId }).slice(0, 32)}`;
const draftRequest = (matrixId: string, draftId: string) => `author-matrix:draft:${matrixId}:${draftId}`;
const same = (a: unknown, b: unknown) => kernelHash(a) === kernelHash(b);
const citationFields = [...EVIDENCE_FIELDS, "note", "interpretation", "excerpt"] as const;
const values = ["reported", "not_reported", "not_applicable", "pending"] as const;
function optionalText(value: unknown, max: number): asserts value is string {
  kernelText(value, max, true);
  if (!value.isWellFormed()) agentFail("invalid_record");
}
function plainRow(row: AuthorMatrixRow) {
  return { id: row.id, entryId: row.entryId, linkId: row.linkId, selected: row.selected,
    fields: row.fields, fieldStates: row.fieldStates, note: row.note, interpretation: row.interpretation,
    citations: row.citations.map(c => ({ linkId: c.linkId, fragmentId: c.sourceRef.fragmentId, start: c.start, end: c.end, quote: c.quote, field: c.field })),
    unverified: row.unverified.filter(item => item !== "author_interpretation_not_verified") };
}

/** Local author matrix, backed by material candidates and an atomic author event, never an agent Run. */
export class KernelAuthorMatrix {
  readonly materials: KernelMaterials;
  readonly register: KernelLiteratureRegister;
  constructor(readonly db: StorageDatabase, readonly projectId: string, faultInjection?: (point: "blob_published" | "candidate_saved") => void) {
    this.materials = new KernelMaterials(db, projectId, faultInjection);
    this.register = new KernelLiteratureRegister(db, projectId);
  }
  private events(matrixId?: string) {
    const rows = this.db.all<AuthorMatrixEventRow>("SELECT project_id,matrix_id,sequence,request_id,input_hash,data FROM research_author_matrix_events WHERE project_id=? ORDER BY matrix_id,sequence", this.projectId);
    const events = validateAuthorMatrixEvents(rows, this.projectId);
    return matrixId ? events.filter(event => event.matrixId === matrixId) : events;
  }
  private registerEvents() {
    return validateLiteratureRegisterEvents(this.db.all<RegisterEventRow>("SELECT project_id,sequence,request_id,input_hash,data FROM research_literature_register_events WHERE project_id=? ORDER BY sequence", this.projectId), this.projectId);
  }
  private receipt(artifactId: string, revisionId: string) {
    for (const row of this.db.all<{ data: string }>("SELECT data FROM research_transition_receipts WHERE project_id=?", this.projectId)) try {
      const receipt = parseKernelReceipt(JSON.parse(row.data));
      if (receipt.projectId !== this.projectId || !receipt.reviewId || !["register_material", "append_revision"].includes(receipt.effectKind) ||
        !receipt.resultingObjects.some(object => object.kind === "artifact" && object.id === artifactId) || !receipt.resultingObjects.some(object => object.kind === "revision" && object.id === revisionId)) continue;
      const reviewRow = this.db.get<{ data: string }>("SELECT data FROM research_reviews WHERE project_id=? AND review_id=?", this.projectId, receipt.reviewId);
      if (!reviewRow) continue;
      const review = parseKernelReview(JSON.parse(reviewRow.data));
      if (review.status === "committed" && review.terminalOutcome?.receiptId === receipt.id) return { receiptId: receipt.id, reviewId: review.id };
    } catch { /* An unrelated invalid receipt cannot establish authority. */ }
    return agentFail("authority_required");
  }
  private snapshot(input: unknown, current = false): AuthorPreparationSnapshot {
    const reference = parseAuthorPreparationRef(input), events = this.registerEvents();
    const event = events.find(item => item.operation === "prepare" && item.sequence === reference.revision && (item.payload as RegisterPreparation).id === reference.id);
    const preparation = event?.payload as RegisterPreparation | undefined;
    if (!preparation || kernelHash(preparation) !== reference.digest) agentFail("source_missing");
    const projected = this.register.read({}).preparations.find(item => item.id === reference.id && item.revision === reference.revision);
    if (!projected || (current && projected.state !== "current")) agentFail("source_changed");
    const rules = events.find(item => item.operation === "rules" && item.sequence === preparation.rulesRevision)?.payload as RegisterRules | undefined;
    if (rules?.question !== preparation.question) agentFail("corrupt_state");
    const decisions = preparation.decisions.map(item => {
      const found = events.find(eventItem => eventItem.operation === "decide" && eventItem.sequence === item.revision)?.payload as RegisterDecisionRecord | undefined;
      if (found?.entryId !== item.entryId || found.decision !== "include") return agentFail("corrupt_state");
      return found;
    });
    const entries = decisions.map(decision => {
      const binding = decision.binding, read = this.materials.read({ artifactId: binding.artifactId, revisionId: binding.revisionId });
      if (read.material.candidateId !== binding.candidateId || this.receipt(binding.artifactId, binding.revisionId).receiptId !== binding.receiptId) agentFail("source_changed");
      let raw: { inputDigest?: unknown; entries?: unknown };
      try { raw = JSON.parse(read.text) as typeof raw; } catch { return agentFail("corrupt_state"); }
      if (raw.inputDigest !== binding.batchDigest || !Array.isArray(raw.entries)) agentFail("source_changed");
      const found = raw.entries.map(parseBibliographyEntry).find(entry => entry.id === binding.entryId && entry.contentDigest === binding.entryDigest);
      if (!found) agentFail("source_changed");
      const { citekey, title, authors, year, date, doi, entryType, format } = projectBibliographyEntry(found);
      return { entryId: binding.entryId, binding, projection: { citekey, title, authors, year, date, doi, entryType, format } };
    });
    return { reference, preparation, rules, decisions, entries };
  }
  private initial(reference: AuthorPreparationRef): AuthorMatrixDocument {
    const snapshot = this.snapshot(reference, true), preparation = snapshot.preparation;
    return { format: "sestina-author-evidence-matrix", schemaVersion: "1.0.0", sourceType: "local_author", projectId: this.projectId,
      matrixId: matrixIdentity(this.projectId, reference), draftId: null, preparation: reference, preparations: [snapshot],
      question: preparation.question, extractionGoal: preparation.extractionGoal, rows: [],
      coverage: this.coverage(snapshot, []), dependencies: [], version: 0, previousDraftId: null, requestHash: null };
  }
  private link(snapshot: AuthorPreparationSnapshot, linkId: unknown, entryId?: string) {
    agentId(linkId);
    const link = snapshot.preparation.links.find(item => item.id === linkId) ?? agentFail("relation_mismatch");
    if (entryId && link.entryId !== entryId) agentFail("relation_mismatch");
    return link;
  }
  private source(link: RegisterLink, fragmentId?: string) {
    const read = this.materials.read({ artifactId: link.artifactId, revisionId: link.revisionId, ...(fragmentId ? { fragmentId } : {}) });
    if (read.material.original.digest !== link.originalDigest || read.material.parsed.digest !== link.parsedDigest || read.material.privacyVersion !== link.permissionVersion || read.material.availability !== link.availability || !same(read.material.gaps, link.gaps) || !same(read.fragments.map(fragment => fragment.id), link.fragmentIds)) agentFail("source_changed");
    return read;
  }
  private normalizeRow(raw: unknown, snapshot: AuthorPreparationSnapshot): AuthorMatrixRow {
    const value = kernelRecord(raw, ["id", "entryId", "linkId", "sourcePreparation", "selected", "fields", "fieldStates", "note", "interpretation", "citations", "unverified"]);
    agentId(value.id); agentId(value.entryId); agentId(value.linkId);
    if (typeof value.selected !== "boolean" || !snapshot.preparation.entryIds.includes(value.entryId)) agentFail("relation_mismatch");
    const link = this.link(snapshot, value.linkId, value.entryId);
    if (value.sourcePreparation !== undefined && !same(parseAuthorPreparationRef(value.sourcePreparation), snapshot.reference)) agentFail("relation_mismatch");
    const fields = kernelRecord(value.fields, [...EVIDENCE_FIELDS]), fieldStates = kernelRecord(value.fieldStates, [...EVIDENCE_FIELDS]);
    for (const field of EVIDENCE_FIELDS) {
      optionalText(fields[field], 8192);
      if (!values.includes(fieldStates[field] as AuthorFieldState)) agentFail("invalid_record");
      if (fieldStates[field] === "reported" && !fields[field].trim()) agentFail("invalid_record");
    }
    optionalText(value.note, 8192); optionalText(value.interpretation, 8192);
    if (!Array.isArray(value.unverified) || value.unverified.length > 128) agentFail("invalid_record");
    for (const item of value.unverified) kernelText(item, 2048);
    if (!Array.isArray(value.citations) || value.citations.length > 64) agentFail("invalid_record");
    const citations: AuthorMatrixCitation[] = value.citations.map(rawCitation => {
      const c = kernelRecord(rawCitation, ["linkId", "fragmentId", "start", "end", "quote", "field"]);
      const citedLink = this.link(snapshot, c.linkId, String(value.entryId)); agentId(c.fragmentId);
      kernelInteger(c.start, 0); kernelInteger(c.end, 0); kernelText(c.quote, 2048);
      if (!c.quote.isWellFormed() || c.end <= c.start || c.end - c.start !== c.quote.length || !citationFields.includes(c.field as AuthorCitationField)) agentFail("quote_mismatch");
      const read = this.source(citedLink, c.fragmentId), rawRef = read.sourceRef ?? agentFail("source_missing");
      if (rawRef.artifactId !== citedLink.artifactId || rawRef.revisionId !== citedLink.revisionId) agentFail("source_changed");
      const ref = rawRef as MaterialSourceRef;
      if (!citedLink.fragmentIds.includes(c.fragmentId) || c.end > read.text.length || read.text.slice(c.start, c.end) !== c.quote) agentFail("quote_mismatch");
      return { linkId: citedLink.id, field: c.field as AuthorCitationField, sourceKey: sourceKey(ref), start: c.start, end: c.end, quote: c.quote, sourceRef: ref,
        locator: { ...ref.locator, start: ref.locator.start + c.start, end: ref.locator.start + c.end } };
    });
    if (new Set(citations.map(item => kernelHash(item))).size !== citations.length) agentFail("invalid_record");
    const unverified = [...new Set((value.unverified as string[]).filter(item => item !== "author_interpretation_not_verified"))];
    if (value.interpretation.trim() && !unverified.includes("author_interpretation_not_verified")) unverified.push("author_interpretation_not_verified");
    return { id: value.id, entryId: value.entryId, linkId: value.linkId, materialId: link.artifactId, sourcePreparation: snapshot.reference, selected: value.selected,
      fields: fields as EvidenceFields, fieldStates: fieldStates as Record<keyof EvidenceFields, AuthorFieldState>, note: value.note, interpretation: value.interpretation, citations, unverified };
  }
  private coverage(snapshot: AuthorPreparationSnapshot, rows: AuthorMatrixRow[]): AuthorMatrixDocument["coverage"] {
    const preparation = snapshot.preparation;
    return { entryCount: preparation.entryIds.length, evidenceCount: rows.length, missing: preparation.missing, relations: preparation.relations,
      materials: preparation.materials.map(material => {
        const link = preparation.links.find(item => item.artifactId === material.artifactId && item.revisionId === material.revisionId) ?? agentFail("corrupt_state"),
          read = this.source(link), supplied = preparation.workflow.config.materials.find(item => item.artifactId === material.artifactId && item.revisionId === material.revisionId) ?? agentFail("corrupt_state");
        return { artifactId: material.artifactId, revisionId: material.revisionId, name: read.material.name, providedScope: supplied.providedScope,
          availability: link.availability, gaps: link.gaps, suppliedCharacters: read.text.length, suppliedFragments: read.fragments.length,
          authorConfirmedRanges: rows.flatMap(row => row.citations.filter(c => c.sourceRef.artifactId === material.artifactId && c.sourceRef.revisionId === material.revisionId).map(c => ({ sourceKey: c.sourceKey, start: c.start, end: c.end }))), modelReadRanges: [] };
      }) };
  }
  private dependencies(snapshots: AuthorPreparationSnapshot[], rows: AuthorMatrixRow[]): AgentMaterialScope[] {
    const refs = new Map<string, AgentMaterialScope>();
    for (const row of rows) {
      const snapshot = snapshots.find(item => same(item.reference, row.sourcePreparation)) ?? agentFail("corrupt_state");
      for (const linkId of [row.linkId, ...row.citations.map(citation => citation.linkId)]) {
        const link = this.link(snapshot, linkId, row.entryId), material = snapshot.preparation.materials.find(item => item.artifactId === link.artifactId && item.revisionId === link.revisionId) ?? agentFail("corrupt_state");
        refs.set(`${material.artifactId}:${material.revisionId}`, { ...material });
      }
    }
    return [...refs.values()];
  }
  private record(event: AuthorMatrixEvent) {
    const candidate = this.materials.byRequest(event.draftRequestId) ?? agentFail("source_missing");
    if (candidate.material.original.digest !== event.draftDigest) agentFail("corrupt_state");
    let raw: unknown;
    try { raw = JSON.parse(this.materials.read({ candidateId: candidate.id }).text) as unknown; }
    catch { return agentFail("corrupt_state"); }
    const value = kernelRecord(raw, ["format", "schemaVersion", "sourceType", "projectId", "matrixId", "draftId", "preparation", "preparations", "question", "extractionGoal", "rows", "coverage", "dependencies", "version", "previousDraftId", "requestHash"]);
    if (value.format !== "sestina-author-evidence-matrix" || value.schemaVersion !== "1.0.0" || value.sourceType !== "local_author" || value.projectId !== this.projectId || value.matrixId !== event.matrixId || value.draftId !== event.draftId || value.version !== event.sequence || value.previousDraftId !== event.previousDraftId || value.requestHash !== event.inputHash || !Array.isArray(value.preparations) || !Array.isArray(value.rows)) agentFail("corrupt_state");
    const doc = value as unknown as AuthorMatrixDocument;
    const snapshots = doc.preparations.map(item => this.snapshot(item.reference));
    if (!same(snapshots, doc.preparations) || new Set(snapshots.map(item => kernelHash(item.reference))).size !== snapshots.length) agentFail("corrupt_state");
    const current = snapshots.find(item => same(item.reference, doc.preparation)) ?? agentFail("corrupt_state");
    if (doc.question !== current.preparation.question || doc.extractionGoal !== current.preparation.extractionGoal || doc.rows.length > 128 || new Set(doc.rows.map(row => row.id)).size !== doc.rows.length) agentFail("corrupt_state");
    for (const row of doc.rows) {
      const source = snapshots.find(item => same(item.reference, row.sourcePreparation)) ?? agentFail("corrupt_state");
      if (!same(this.normalizeRow({ ...plainRow(row), sourcePreparation: row.sourcePreparation }, source), row)) agentFail("corrupt_state");
    }
    if (!same(doc.coverage, this.coverage(current, doc.rows)) || !same(doc.dependencies, this.dependencies(snapshots, doc.rows))) agentFail("corrupt_state");
    return { candidate, doc };
  }
  private initialForMatrix(matrixId: string) {
    const preparations = this.register.read({}).preparations;
    const found = preparations.find(prep => matrixIdentity(this.projectId, prep.workflow.config.registerPreparation) === matrixId) ?? agentFail("source_missing");
    return this.initial(found.workflow.config.registerPreparation);
  }
  private currentRecord(matrixId: string, draftId?: string) {
    const events = this.events(matrixId), event = draftId ? events.find(item => item.draftId === draftId) : events.at(-1);
    if (!event) return draftId ? agentFail("source_missing") : null;
    return this.record(event);
  }
  private eventForCandidate(matrixId: string, candidateId: string) {
    const candidate = this.db.get<{ request_id: string }>("SELECT request_id FROM research_material_candidates WHERE project_id=? AND candidate_id=?", this.projectId, candidateId);
    return this.events(matrixId).find(event => event.draftRequestId === candidate?.request_id) ?? agentFail("source_missing");
  }
  private adopted(matrixId: string) {
    const adopted: { artifactId: string; revisionId: string; current: boolean; receiptId: string; reviewId: string; draftId: string }[] = [];
    for (const artifact of this.materials.list().artifacts) for (const revision of artifact.revisions) {
      const marker = revision.managedMaterial?.authorMatrix;
      if (marker?.matrixId !== matrixId) continue;
      const event = this.eventForCandidate(matrixId, marker.draftCandidateId);
      const proof = this.receipt(artifact.id, revision.id);
      adopted.push({ artifactId: artifact.id, revisionId: revision.id, current: artifact.activeRevisionId === revision.id, ...proof, draftId: event.draftId });
    }
    return adopted;
  }
  private states(doc: AuthorMatrixDocument) {
    const first = this.register.read({ offset: 0, limit: 100 }), all = [...first.entries];
    for (let offset = 100; offset < first.total; offset += 100) all.push(...this.register.read({ offset, limit: 100 }).entries);
    const currentPreparation = doc.preparations.find(item => same(item.reference, doc.preparation)) ?? agentFail("corrupt_state");
    return doc.rows.map(row => {
      const snapshot = doc.preparations.find(item => same(item.reference, row.sourcePreparation)) ?? agentFail("corrupt_state"),
        entry = all.find(item => item.id === row.entryId), decision = snapshot.decisions.find(item => item.entryId === row.entryId),
        relevant = [...new Set([row.linkId, ...row.citations.map(c => c.linkId)])].map(linkId => this.link(snapshot, linkId, row.entryId));
      let state: "current" | "needs_review" | "unavailable" = "current";
      if (!entry || !decision || !entry.sources.some(source => source.artifactId === decision.binding.artifactId && source.revisionId === decision.binding.revisionId && source.entryDigest === decision.binding.entryDigest && source.state !== "unavailable")) state = "unavailable";
      for (const link of relevant) {
        const current = entry?.links.find(item => item.id === link.id);
        try { this.source(link); } catch { state = "unavailable"; }
        if (current?.state === "unavailable") state = "unavailable";
        if (state !== "unavailable" && (current?.state !== "current" || !same(Object.fromEntries(Object.entries(current).filter(([key]) => key !== "state" && key !== "readState")), link))) state = "needs_review";
      }
      if (state !== "unavailable" && !same(snapshot.reference, currentPreparation.reference) &&
          (snapshot.preparation.question !== currentPreparation.preparation.question || snapshot.preparation.extractionGoal !== currentPreparation.preparation.extractionGoal ||
           !currentPreparation.preparation.entryIds.includes(row.entryId) ||
           !same(snapshot.preparation.decisions.find(item => item.entryId === row.entryId), currentPreparation.preparation.decisions.find(item => item.entryId === row.entryId)) ||
           relevant.some(link => !currentPreparation.preparation.links.some(item => same(item, link))))) state = "needs_review";
      if (state !== "unavailable" && (first.rules?.revision !== snapshot.rules.revision || entry?.decision?.revision !== decision?.revision || entry?.needsReview || entry?.links.filter(link => link.state === "current").some(link => !snapshot.preparation.links.some(old => old.id === link.id)))) state = "needs_review";
      return { rowId: row.id, entryId: row.entryId, state };
    });
  }
  private projection(doc: AuthorMatrixDocument) {
    const dependencyStates = this.states(doc), adopted = this.adopted(doc.matrixId), markdown = renderAuthorMatrix(doc);
    return { document: doc, draftId: doc.draftId, dependencyStates, adopted, markdown,
      materials: doc.coverage.materials, relations: doc.coverage.relations, missing: doc.coverage.missing,
      previewHash: kernelHash({ doc, dependencyStates, adopted, markdown }) };
  }
  open(input: unknown) {
    const v = kernelRecord(input, ["preparation"]), reference = parseAuthorPreparationRef(v.preparation), matrixId = matrixIdentity(this.projectId, reference);
    return withMaterialVerificationScope(this.db, this.projectId, () => this.projection(this.currentRecord(matrixId)?.doc ?? this.initial(reference)));
  }
  read(input: unknown) {
    const v = kernelRecord(input, ["matrixId", "draftId"]); agentId(v.matrixId); if (v.draftId !== undefined && v.draftId !== null) agentId(v.draftId);
    const matrixId = v.matrixId, draftId = typeof v.draftId === "string" ? v.draftId : undefined;
    return withMaterialVerificationScope(this.db, this.projectId, () => this.projection(this.currentRecord(matrixId, draftId)?.doc ?? this.initialForMatrix(matrixId)));
  }
  material(input: unknown) {
    const v = kernelRecord(input, ["matrixId", "linkId", "fragmentId", "preparation"]); agentId(v.matrixId); agentId(v.linkId); if (v.fragmentId !== undefined) agentId(v.fragmentId);
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const existing = this.currentRecord(v.matrixId as string), initial = existing?.doc ?? this.initialForMatrix(v.matrixId as string),
        reference = v.preparation === undefined ? initial.preparation : parseAuthorPreparationRef(v.preparation), snapshot = this.snapshot(reference), link = this.link(snapshot, v.linkId),
        source = this.source(link, v.fragmentId as string | undefined), provided = snapshot.preparation.workflow.config.materials.find(item => item.artifactId === link.artifactId && item.revisionId === link.revisionId);
      return { link, material: { artifactId: link.artifactId, revisionId: link.revisionId, name: source.material.name, availability: source.material.availability, gaps: source.material.gaps, providedScope: provided?.providedScope ?? "unknown", newerRevisionId: source.newerRevisionId },
        relations: snapshot.preparation.relations.filter(item => item.artifactId === link.artifactId && item.revisionId === link.revisionId), fragments: source.fragments,
        fragment: v.fragmentId === undefined ? null : { id: v.fragmentId, sourceRef: source.sourceRef ?? agentFail("source_missing"), text: source.text } };
    });
  }
  async save(input: unknown, actorId: string) {
    agentId(actorId);
    const v = kernelRecord(structuredClone(input), ["matrixId", "preparation", "requestId", "expectedDraftId", "rows"]);
    agentId(v.matrixId); agentId(v.requestId); if (v.expectedDraftId !== null) agentId(v.expectedDraftId);
    const reference = parseAuthorPreparationRef(v.preparation), matrixId = v.matrixId, requestId = v.requestId,
      inputHash = kernelBytesHash(JSON.stringify(v)), events = this.events(matrixId), replay = events.find(event => event.requestId === requestId);
    if (replay) {
      if (replay.inputHash !== inputHash || replay.actorId !== actorId) agentFail("idempotency_conflict");
      return this.projection(this.record(replay).doc);
    }
    const previous = events.at(-1), before = previous ? this.record(previous).doc : this.initial(reference);
    if (before.matrixId !== matrixId || (previous?.draftId ?? null) !== v.expectedDraftId) agentFail("stale_revision");
    const current = this.snapshot(reference, true);
    if (!Array.isArray(v.rows) || v.rows.length > 128) agentFail("invalid_record");
    const rows = v.rows.map(raw => {
      const data = kernelRecord(raw, ["id", "entryId", "linkId", "sourcePreparation", "selected", "fields", "fieldStates", "note", "interpretation", "citations", "unverified"]);
      const old = before.rows.find(row => row.id === data.id), copy = { ...data }; delete copy.sourcePreparation;
      if (Array.isArray(copy.unverified)) copy.unverified = copy.unverified.filter(item => item !== "author_interpretation_not_verified");
      const previousInput = old ? plainRow(old) : null;
      if (old && previousInput && typeof copy.selected === "boolean" && same({ ...copy, selected: false }, { ...previousInput, selected: false }) && (data.sourcePreparation === undefined || same(data.sourcePreparation, old.sourcePreparation))) return { ...old, selected: copy.selected };
      if (old && !same(old.sourcePreparation, current.reference) && (data.sourcePreparation === undefined || !same(parseAuthorPreparationRef(data.sourcePreparation), current.reference))) agentFail("source_selection_required");
      return this.normalizeRow(data, current);
    });
    if (new Set(rows.map(row => row.id)).size !== rows.length) agentFail("invalid_record");
    const used = new Set(rows.map(row => kernelHash(row.sourcePreparation))), snapshots = before.preparations.filter(item => used.has(kernelHash(item.reference)) && !same(item.reference, current.reference));
    snapshots.push(current);
    const draftId = draftIdentity(matrixId, requestId), document: AuthorMatrixDocument = { ...before, matrixId, draftId, preparation: current.reference, preparations: snapshots,
      question: current.preparation.question, extractionGoal: current.preparation.extractionGoal, rows, coverage: this.coverage(current, rows), dependencies: this.dependencies(snapshots, rows),
      version: (previous?.sequence ?? 0) + 1, previousDraftId: previous?.draftId ?? null, requestHash: inputHash };
    const candidateIds = [...new Set(snapshots.flatMap(item => [
      ...item.entries.map(entry => entry.binding.candidateId),
      ...item.preparation.materials.map(ref => this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId }).material.candidateId),
    ]))];
    if (candidateIds.length > 128) agentFail("material_output_limit");
    const body = JSON.stringify(document), event: AuthorMatrixEvent = { schemaVersion: "1.0.0", projectId: this.projectId, matrixId, sequence: document.version, requestId, inputHash, draftId,
      draftRequestId: draftRequest(matrixId, draftId), draftDigest: kernelBytesHash(body), previousDraftId: document.previousDraftId, actorId, createdAt: new Date().toISOString() };
    const guard = () => {
      if ((this.events(matrixId).at(-1)?.draftId ?? null) !== document.previousDraftId) agentFail("stale_revision");
      this.snapshot(reference, true);
      for (const row of rows) {
        const snapshot = snapshots.find(item => same(item.reference, row.sourcePreparation)) ?? agentFail("corrupt_state");
        if (!same(this.normalizeRow({ ...plainRow(row), sourcePreparation: row.sourcePreparation }, snapshot), row)) agentFail("source_changed");
      }
      this.db.withKernelWrite("workflow", () => {
        this.db.run("INSERT INTO research_author_matrix_events(project_id,matrix_id,sequence,request_id,input_hash,data) VALUES(?,?,?,?,?,?)", this.projectId, matrixId, event.sequence, requestId, inputHash, JSON.stringify(event));
      });
    };
    await this.materials.intake({ requestId: event.draftRequestId, name: "作者证据矩阵草稿.json", mode: "text", text: body, derivedFromCandidateIds: candidateIds }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, guard);
    return this.projection(this.record(event).doc);
  }
  assertCurrent(doc: AuthorMatrixDocument) {
    const states = this.states(doc), selected = new Set(doc.rows.filter(row => row.selected).map(row => row.id));
    if (states.some(state => selected.has(state.rowId) && state.state !== "current")) agentFail("literature_dependency_stale");
    const selectedSources = new Set(doc.rows.filter(row => row.selected).flatMap(row => {
      const snapshot = doc.preparations.find(item => same(item.reference, row.sourcePreparation)) ?? agentFail("corrupt_state");
      return [row.linkId, ...row.citations.map(citation => citation.linkId)].map(linkId => {
        const link = this.link(snapshot, linkId, row.entryId); return `${link.artifactId}:${link.revisionId}`;
      });
    }));
    for (const dependency of doc.dependencies.filter(dep => selectedSources.has(`${dep.artifactId}:${dep.revisionId}`))) {
      const source = this.materials.read({ artifactId: dependency.artifactId, revisionId: dependency.revisionId });
      if (source.newerRevisionId || source.material.parsed.digest !== dependency.contentHash || source.material.privacyVersion !== dependency.permissionVersion) agentFail("literature_dependency_stale");
    }
  }
  selection(input: unknown) {
    const v = kernelRecord(input, ["matrixId", "draftId", "previewHash", "reason", "target"]);
    agentId(v.matrixId); agentId(v.draftId); kernelSha(v.previewHash); kernelText(v.reason, 4096);
    const event = this.events(v.matrixId).at(-1) ?? agentFail("source_missing");
    if (event.draftId !== v.draftId) agentFail("stale_revision");
    const doc = this.record(event).doc, preview = this.projection(doc);
    if (preview.previewHash !== v.previewHash) agentFail("literature_preview_changed");
    if (!doc.rows.some(row => row.selected)) agentFail("literature_selection_empty");
    this.assertCurrent(doc);
    let target: { artifactId: string; revisionId: string } | null = null;
    const active = preview.adopted.filter(item => item.current);
    if (v.target !== null && v.target !== undefined) {
      const ref = kernelRecord(v.target, ["artifactId", "revisionId"]); agentId(ref.artifactId); agentId(ref.revisionId);
      const chosen = active.find(item => item.artifactId === ref.artifactId && item.revisionId === ref.revisionId) ?? agentFail("revision_baseline_changed");
      this.matrix({ artifactId: chosen.artifactId, revisionId: chosen.revisionId });
      target = { artifactId: chosen.artifactId, revisionId: chosen.revisionId };
    } else if (active.length) agentFail("revision_baseline_changed");
    return { doc, preview, target, reason: v.reason, input: v, key: `author-matrix:review:${kernelHash(v)}` };
  }
  published(doc: AuthorMatrixDocument): AuthorMatrixDocument {
    const rows = doc.rows.filter(row => row.selected), snapshot = doc.preparations.find(item => same(item.reference, doc.preparation)) ?? agentFail("corrupt_state");
    return { ...doc, rows, coverage: this.coverage(snapshot, rows), dependencies: this.dependencies(doc.preparations, rows) };
  }
  async prepareCandidate(selection: ReturnType<KernelAuthorMatrix["selection"]>) {
    const { doc, target, key } = selection, event = this.events(doc.matrixId).find(item => item.draftId === doc.draftId) ?? agentFail("source_missing"),
      draft = this.record(event).candidate, published = this.published(doc), text = JSON.stringify(published, null, 2), prep = doc.preparation;
    this.selection(selection.input);
    return this.materials.intake({ requestId: key, name: "作者文献证据矩阵.json", mode: "text", text, derivedFromCandidateIds: [draft.id] },
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, () => { this.selection(selection.input); },
      { kind: "evidence_matrix", sourceType: "local_author", matrixId: doc.matrixId, draftCandidateId: draft.id,
        preparationId: prep.id, preparationRevision: prep.revision, preparationDigest: prep.digest, ...(target ? { target } : {}) });
  }
  private materialDocument(material: ManagedMaterial) {
    const marker = material.authorMatrix ?? agentFail("matrix_not_adopted"), event = this.eventForCandidate(marker.matrixId, marker.draftCandidateId), { doc } = this.record(event);
    if (marker.preparationId !== doc.preparation.id || marker.preparationRevision !== doc.preparation.revision || marker.preparationDigest !== doc.preparation.digest || !material.derivedFromCandidateIds?.includes(marker.draftCandidateId)) agentFail("literature_binding_changed");
    const published = this.published(doc);
    if (material.original.digest !== kernelBytesHash(JSON.stringify(published, null, 2))) agentFail("literature_binding_changed");
    return { doc, published, event };
  }
  validateMaterial(material: ManagedMaterial) {
    if (!material.authorMatrix) return;
    const { doc, event } = this.materialDocument(material), marker = material.authorMatrix;
    if (this.events(doc.matrixId).at(-1)?.draftId !== event.draftId) throw new KernelFault("stale_revision");
    try { this.assertCurrent(doc); }
    catch (error) { if (error instanceof AgentFault && error.code === "literature_dependency_stale") throw new KernelFault("stale_object"); throw error; }
    const active = this.adopted(doc.matrixId).filter(item => item.current);
    if (marker.target) {
      if (!active.some(item => item.artifactId === marker.target?.artifactId && item.revisionId === marker.target.revisionId)) agentFail("revision_baseline_changed");
    } else if (active.length) agentFail("revision_baseline_changed");
  }
  matrix(ref: { artifactId: string; revisionId: string }) {
    const source = this.materials.read(ref);
    if (!source.material.authorMatrix) agentFail("matrix_not_adopted");
    const proof = this.receipt(ref.artifactId, ref.revisionId), { published } = this.materialDocument(source.material);
    return { source, doc: published, dependencyStates: this.states(published), ...proof };
  }
}

/** This is a readable record of author judgments, not a claim of scientific verification. */
export function renderAuthorMatrix(doc: AuthorMatrixDocument) {
  const cell = (value: string) => value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
  const snapshot = doc.preparations.find(item => same(item.reference, doc.preparation)) ?? agentFail("corrupt_state");
  const rows = doc.rows.filter(row => row.selected);
  const lines = rows.map(row => {
    const fields = EVIDENCE_FIELDS.map(field => row.fieldStates[field] === "reported" ? row.fields[field] : `[${row.fieldStates[field]}] ${row.fields[field]}`.trim());
    const citations = row.citations.map(c => `${c.field}: “${c.quote}” (${c.sourceKey}; UTF-16 ${c.start}–${c.end}; ${JSON.stringify(c.locator)}; link ${c.linkId})`).join("\n");
    return `| ${[row.id, row.entryId, ...fields, citations, row.note, row.interpretation, row.unverified.join("; ")].map(cell).join(" | ")} |`;
  });
  return `# 作者文献证据矩阵 / Author evidence matrix\n\n研究问题 / Research question: ${doc.question}\n\n整理目标 / Extraction goal: ${doc.extractionGoal}\n\n筛选规则 / Screening rules: ${snapshot.rules.rules}\n\n作者归纳与解释是作者判断；准确摘录不证明解释成立。Author interpretation is not validated by an exact quotation.\n\n| 行 / Row | 文献条目 / Entry | 问题或概念 / Concept | 对象与语境 / Context | 方法或论证 / Method | 发现或主张 / Finding | 限制与反例 / Limits | 原文和确切位置 / Quotes and exact locations | 作者笔记 / Notes | 作者解释 / Interpretation | 待核 / Unverified |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n${lines.join("\n")}\n\n## 准备范围 / Preparation scope\n\n文献条目 / Bibliography entries: ${doc.coverage.entryCount}; 证据行 / Evidence rows: ${rows.length}.\n\n${snapshot.entries.map(entry => { const p = entry.projection as { title?: string | null }; return `- ${entry.entryId}: ${p.title ?? "[未提供题名 / title unavailable]"}`; }).join("\n")}\n\n### 材料关系 / Material relations\n\n${doc.coverage.relations.map(relation => `- ${relation.entryId}: ${relation.artifactId} / ${relation.revisionId} / ${relation.part} / ${relation.providedCoverage}`).join("\n")}\n\n### 缺口 / Gaps\n\n${doc.coverage.missing.map(item => `- ${item.entryId}: ${item.reason}`).join("\n")}\n\n### 提供与解析范围 / Supplied and parsed scope\n\n${doc.coverage.materials.map(item => `- ${item.name} (${item.revisionId}): supplied ${item.providedScope}; parsing ${item.availability}; ${item.suppliedCharacters} UTF-16; ${item.gaps.join("; ")}; author selected ${item.authorConfirmedRanges.length} ranges; model read ${item.modelReadRanges.length} ranges`).join("\n")}\n`;
}
