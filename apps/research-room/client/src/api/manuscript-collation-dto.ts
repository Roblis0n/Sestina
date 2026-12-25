export type CollationChoiceDto = { locationId: string } & (
  { choice: "local" | "target" | "baseline" | "pending" } | { choice: "return"; returnId: string } | { choice: "manual"; text: string }
);
export interface CollationLocationDto {
  locationId: string; sectionId: string; sectionTitle: string; blockId: string; start: number; end: number;
  baselineText: string; targetText: string; localText: string; returns: { returnId: string; text: string; changed: boolean; status?: "verified" | "unknown" | "removed" }[];
  kind: "shared" | "independent" | "conflict" | "local" | "unchanged"; reason?: "overlap" | "source_changed" | "unmapped" | "ambiguous" | "protected";
  beforeContext: string; afterContext: string; choice: CollationChoiceDto | null; finalText: string | null;
}
export interface CollationReturnDto {
  returnId: string; label: string; name: string; digest: string; importedAt: string; candidateId: string; sentPath: string;
  authors: string[]; comments: CollationCommentDto[];
  changes: { changeId: string; blockId: string; before: string; after: string; returned: string; start: number; end: number; authors: string[];
    status: "target" | "baseline" | "pending" | "rewritten" | "additional" | "unknown" }[];
  issues: string[];
}
export interface CollationCommentDto {
  author: string; text: string; selection?: string; priorQuote?: string; status: "new" | "historical" | "selection_changed" | "changed" | "unknown";
  kind?: "root" | "reply"; paragraphId?: string; durableId?: string; rootParagraphId?: string; rootDurableId?: string; rootCommentId?: string;
  anchor?: { sectionId: string; blockId: string; nodeId: string; bookmark: string; start: number; end: number; visibleText: string; sentText: string; hasRevisions: boolean };
  currentText?: string; opinionCandidateId?: string; opinionItemId?: string;
}
export interface ManuscriptCollationWorkspaceDto {
  manuscriptId: string; historyId: string; version: number; baseRevisionId: string; targetRevisionId: string; localDraftId: string; latestDraftId: string;
  returnIds: string[]; returns: CollationReturnDto[]; choices: CollationChoiceDto[]; locations: CollationLocationDto[];
  edits: { blockId: string; text: string }[]; complete: boolean; stale: boolean;
  candidateId?: string; historical?: boolean;
}

function invalid(): never { throw Error("invalid_manuscript_collation_projection"); }
function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function list<T>(value: unknown, read: (item: unknown) => T): T[] { return Array.isArray(value) ? value.map(read) : invalid(); }
function string(value: unknown): string { return typeof value === "string" ? value : invalid(); }
function id(value: unknown): string { const result = string(value); return /^[A-Za-z0-9_.:-]{1,256}$/u.test(result) ? result : invalid(); }
function int(value: unknown): number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid(); }
function bool(value: unknown): boolean { return typeof value === "boolean" ? value : invalid(); }
function oneOf<const T extends string>(value: unknown, allowed: readonly T[]): T { return allowed.find(item => item === value) ?? invalid(); }
function decodeChoice(value: unknown): CollationChoiceDto {
  const v = row(value), locationId = id(v.locationId), choice = oneOf(v.choice, ["local", "target", "baseline", "pending", "return", "manual"]);
  if (choice === "return") return { locationId, choice, returnId: id(v.returnId) };
  if (choice === "manual") return { locationId, choice, text: string(v.text) };
  return { locationId, choice };
}

function decodeComment(value: unknown): CollationCommentDto {
  const c = row(value);
  const status = oneOf(c.status, ["new", "historical", "selection_changed", "changed", "unknown"]);
  const kind = c.kind === undefined ? undefined : oneOf(c.kind, ["root", "reply"]);
  const anchor = c.anchor === undefined ? undefined : row(c.anchor);
  const start = anchor ? int(anchor.start) : 0, end = anchor ? int(anchor.end) : 0;
  const visibleText = anchor ? string(anchor.visibleText) : "";
  if (anchor && (start >= end || end > visibleText.length)) invalid();
  const ids = ["paragraphId", "durableId", "rootParagraphId", "rootDurableId", "rootCommentId", "opinionCandidateId", "opinionItemId"] as const;
  const verifiedIds: Partial<Record<typeof ids[number], string>> = {};
  for (const key of ids) {
    if (c[key] === undefined || c[key] === "" && status === "unknown" && key !== "opinionCandidateId" && key !== "opinionItemId") continue;
    verifiedIds[key] = id(c[key]);
  }
  if (kind === "root" && (verifiedIds.paragraphId !== verifiedIds.rootParagraphId || verifiedIds.durableId !== verifiedIds.rootDurableId) ||
      verifiedIds.opinionItemId && !verifiedIds.opinionCandidateId ||
      anchor && (!verifiedIds.paragraphId || !verifiedIds.durableId || !verifiedIds.rootParagraphId || !verifiedIds.rootDurableId)) invalid();
  return { author: string(c.author), text: string(c.text), status, ...verifiedIds,
    ...(status === "selection_changed" ? { priorQuote: string(c.priorQuote) } : {}),
    ...(c.selection === undefined ? {} : { selection: string(c.selection) }),
    ...(kind ? { kind } : {}), ...(c.currentText === undefined ? {} : { currentText: string(c.currentText) }),
    ...(anchor ? { anchor: { sectionId: id(anchor.sectionId), blockId: id(anchor.blockId), nodeId: id(anchor.nodeId),
      bookmark: id(anchor.bookmark), start, end, visibleText, sentText: string(anchor.sentText), hasRevisions: bool(anchor.hasRevisions) } } : {}) };
}

export function decodeManuscriptCollationWorkspace(value: unknown, manuscriptId: string, historyId: string, candidateId?: string): ManuscriptCollationWorkspaceDto {
  const v = row(value);
  if (v.manuscriptId !== manuscriptId || v.historyId !== historyId) invalid();
  if (candidateId && (v.candidateId !== candidateId || v.historical !== true)) invalid();
  const returns: CollationReturnDto[] = list(v.returns, raw => {
    const r = row(raw), digest = string(r.digest);
    if (!/^[a-f0-9]{64}$/u.test(digest)) invalid();
    return { returnId: id(r.returnId), label: string(r.label), name: string(r.name), digest, importedAt: string(r.importedAt), candidateId: id(r.candidateId),
      sentPath: string(r.sentPath), authors: list(r.authors, string), issues: list(r.issues, string),
      comments: list(r.comments, decodeComment), changes: list(r.changes, rawChange => {
        const c = row(rawChange), start = int(c.start), end = int(c.end);
        if (end < start) invalid();
        return { changeId: id(c.changeId), blockId: id(c.blockId), before: string(c.before), after: string(c.after), returned: string(c.returned), start, end,
          authors: list(c.authors, string), status: oneOf(c.status, ["target", "baseline", "pending", "rewritten", "additional", "unknown"]) };
      }) };
  });
  const knownReturns = new Set(returns.map(item => item.returnId)), returnIds = list(v.returnIds, id);
  if (knownReturns.size !== returns.length || new Set(returnIds).size !== returnIds.length || returnIds.some(value => !knownReturns.has(value))) invalid();
  const chosenReturns = new Set(returnIds);
  const locations: CollationLocationDto[] = list(v.locations, raw => {
    const l = row(raw), locationId = id(l.locationId), start = int(l.start), end = int(l.end), choice = l.choice === null ? null : decodeChoice(l.choice);
    if (end < start || (choice && (choice.locationId !== locationId || (choice.choice === "return" && !chosenReturns.has(choice.returnId))))) invalid();
    return { locationId, start, end, choice, sectionId: id(l.sectionId), sectionTitle: string(l.sectionTitle), blockId: id(l.blockId),
      baselineText: string(l.baselineText), targetText: string(l.targetText), localText: string(l.localText),
      returns: list(l.returns, rawReturn => {
        const r = row(rawReturn), returnId = id(r.returnId);
        if (!chosenReturns.has(returnId)) invalid();
        return { returnId, text: string(r.text), changed: bool(r.changed), ...(r.status === undefined ? {} : { status: oneOf(r.status, ["verified", "unknown", "removed"]) }) };
      }), kind: oneOf(l.kind, ["shared", "independent", "conflict", "local", "unchanged"]),
      ...(l.reason === undefined ? {} : { reason: oneOf(l.reason, ["overlap", "source_changed", "unmapped", "ambiguous", "protected"]) }),
      beforeContext: string(l.beforeContext), afterContext: string(l.afterContext), finalText: l.finalText === null ? null : string(l.finalText) };
  });
  const choices = list(v.choices, decodeChoice);
  return { manuscriptId, historyId, version: int(v.version), baseRevisionId: id(v.baseRevisionId), targetRevisionId: id(v.targetRevisionId), localDraftId: id(v.localDraftId), latestDraftId: id(v.latestDraftId),
    returnIds, returns, choices, locations, edits: list(v.edits, raw => { const r = row(raw); return { blockId: id(r.blockId), text: string(r.text) }; }),
    complete: bool(v.complete), stale: bool(v.stale), ...(v.candidateId === undefined ? {} : { candidateId: id(v.candidateId) }),
    ...(v.historical === undefined ? {} : { historical: bool(v.historical) }) };
}
