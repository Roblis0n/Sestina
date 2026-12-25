import {
  AgentFault, KernelFault, agentFail, kernelHash, kernelRecord, manuscriptObjectNumbering, manuscriptObjectReferencePattern,
  parseKernelReceipt, parseManuscriptDocument, parseOpinionRound, resultsSourceId,
  type ManagedOpinionProvenance, type ManagedMaterial, type OpinionAuthorFact, type OpinionRound, type ResultsSourceRef,
} from "@sestina/research";
import { withReadSnapshot } from "@sestina/storage";
import { withMaterialVerificationScope, type KernelMaterials } from "./kernel-materials.js";
import { KernelManuscripts } from "./kernel-manuscripts.js";
import { KernelOpinions } from "./kernel-opinions.js";
import { KernelResults } from "./kernel-results.js";

interface Location {
  artifactId: string;
  revisionId: string;
  current: boolean;
}
interface Use extends Location {
  kind: "body" | "table" | "figure" | "reply";
  title: string;
  version: number;
  manuscriptId: string;
  draftId: string;
  sectionTitle: string | null;
  blockId: string | null;
  responseId: string | null;
  excerpt: string;
}
export interface AnalysisUnitUses {
  items: Use[];
  unavailable: number;
}

type Match = (ref: ResultsSourceRef) => boolean;

function excerpt(text: string) {
  const chars = Array.from(text.replace(/\s+/gu, " ").trim());
  return chars.length > 180 ? chars.slice(0, 180).join("") + "…" : chars.join("");
}

function manuscriptUses(
  materials: KernelMaterials, manuscripts: KernelManuscripts, location: Location,
  marker: NonNullable<ManagedMaterial["manuscript"]>, matches: Match,
): Use[] {
  const { manuscriptId, draftId } = marker;
  const { title, version, adoption } = manuscripts.deliveryVersion(manuscriptId, draftId);
  if (adoption?.revisionId !== location.revisionId || adoption.artifactId !== location.artifactId ||
      version !== marker.draftVersion) agentFail("receipt_mismatch");
  const stored = materials.byRequest("manuscript:draft:" + manuscriptId + ":" + draftId) ?? agentFail("source_missing");
  const doc = parseManuscriptDocument(JSON.parse(materials.read({ candidateId: stored.id }).text) as unknown, materials.projectId);
  if (doc.manuscriptId !== manuscriptId || doc.draftId !== draftId || kernelHash(doc) !== marker.documentDigest)
    agentFail("manuscript_binding_changed");
  const numbers = manuscriptObjectNumbering(doc);
  const uses: Use[] = [];
  for (const section of doc.sections) for (const block of section.blocks) {
    if (!block.resultRefs.some(matches) || !block.resultSources.some(source => matches(source.ref))) continue;
    const kind = block.kind === "table" || block.kind === "figure" ? block.kind : "body";
    const text = kind === "figure"
      ? [block.figureCaption, block.figureAltText].find(value => value?.trim()) ?? numbers.get(block.id)?.label ?? block.text
      : kind === "table" ? block.tableTitle ?? numbers.get(block.id)?.label ?? block.text
      : block.text.replace(manuscriptObjectReferencePattern(), (raw: string, _kind: string, id: string) => numbers.get(id)?.label ?? raw);
    uses.push({ ...location, kind, title, version, manuscriptId, draftId, sectionTitle: section.title,
      blockId: block.id, responseId: null, excerpt: excerpt(text) });
  }
  return uses;
}

function cites(fact: OpinionAuthorFact, matches: Match) {
  switch (fact.kind) {
    case "analysis_units": return matches(fact.sourceRef);
    case "supplementary_group_comparison":
    case "word_follow_up_overall_statistics": return matches(fact.oldSourceRef) || matches(fact.newSourceRef);
    case "manuscript_mapping_observation": return matches(fact.basis.oldSourceRef) || matches(fact.basis.newSourceRef);
    case "manuscript_statement_review": return matches(fact.review.sources.old) || matches(fact.review.sources.new);
    default: return false;
  }
}

/** Item-level associations may provide context only. Require a selected
 * response's current, exact claim binding rather than inferring use from them. */
function replyClaims(round: OpinionRound, scope: readonly string[], matches: Match) {
  return round.responses.flatMap(response => {
    if (!response.selected || !response.itemIds.length || response.itemIds.some(id => !scope.includes(id))) return [];
    const spans = new Map<string, string>();
    for (const claim of response.claimBindings) {
      if (response.text.slice(claim.start, claim.end) !== claim.text) agentFail("opinion_binding_changed");
      const linked = claim.kind === "result"
        ? round.items.some(item => response.itemIds.includes(item.id) &&
          item.resultRefs.some(ref => matches(ref) && resultsSourceId(ref) === claim.referenceId))
        : claim.kind === "author_basis" && round.authorAssociations?.some(entry => entry.id === claim.referenceId &&
          response.itemIds.includes(entry.itemId) && cites(entry.fact, matches));
      if (linked) spans.set(String(claim.start) + ":" + String(claim.end), claim.text);
    }
    return spans.size ? [{ responseId: response.id, excerpt: excerpt([...spans.values()].join(" … ")) }] : [];
  });
}

function adoptedReceipts(materials: KernelMaterials) {
  const result = new Map<string, string | null>();
  const rows = materials.db.all<{ receipt_id: string; data: string }>(
    "SELECT receipt_id,data FROM research_transition_receipts WHERE project_id=?", materials.projectId,
  );
  for (const row of rows) {
    try {
      const receipt = parseKernelReceipt(JSON.parse(row.data) as unknown);
      if (receipt.id !== row.receipt_id || receipt.projectId !== materials.projectId || !receipt.reviewId ||
          !["register_material", "append_revision"].includes(receipt.effectKind)) continue;
      for (const target of receipt.resultingObjects) if (target.kind === "revision")
        result.set(target.id, result.has(target.id) ? null : receipt.id);
    } catch (error) {
      // A missing or undecodable receipt leaves its revision unverified below.
      if (!(error instanceof KernelFault || error instanceof SyntaxError)) throw error;
    }
  }
  return result;
}

function replyUses(
  materials: KernelMaterials, manuscripts: KernelManuscripts, opinions: KernelOpinions, location: Location,
  marker: ManagedOpinionProvenance, matches: Match, receipts: ReturnType<typeof adoptedReceipts>,
): Use[] {
  const { artifactId, revisionId } = location;
  const receiptId = receipts.get(revisionId) ?? agentFail("receipt_mismatch");
  const { read } = opinions.receiptForAdoptedRevision({ artifactId, revisionId, receiptId });
  const raw = JSON.parse(materials.read({ candidateId: marker.draftCandidateId }).text) as unknown;
  const snapshot = kernelRecord(raw, ["format", "schemaVersion", "projectId", "roundCandidateId", "round", "authorOperation"]);
  if (snapshot.projectId !== materials.projectId || snapshot.format !== "sestina-opinion-round-snapshot" ||
      snapshot.schemaVersion !== "1.0.0") agentFail("opinion_binding_changed");
  const round = parseOpinionRound(snapshot.round);
  const claims = replyClaims(round, marker.itemIds, matches);
  if (!claims.length) return [];
  opinions.validateMaterial(read.material);
  const draft = round.manuscript.structured ?? agentFail("opinion_binding_changed");
  const { manuscriptId, draftId } = draft;
  const { title, version, adoption } = manuscripts.deliveryVersion(manuscriptId, draftId);
  if (adoption?.artifactId !== round.manuscript.artifactId || adoption.revisionId !== round.manuscript.revisionId ||
      adoption.receiptId !== draft.receiptId) agentFail("receipt_mismatch");
  return claims.map(claim => ({ ...location, ...claim, kind: "reply", title, version, manuscriptId, draftId,
    sectionTitle: null, blockId: null }));
}

/** The input proof is mandatory. A problem proving one historical use never
 * changes the count, mean, or availability of the original calculation. */
export function analysisUnitUses(materials: KernelMaterials, sourceRef: ResultsSourceRef): AnalysisUnitUses {
  return withReadSnapshot(materials.db, () => withMaterialVerificationScope(materials.db, materials.projectId, () => {
    const source = new KernelResults(materials.db, materials.projectId).verifiedSource(sourceRef);
    const matches = (ref: ResultsSourceRef) => ref.runId === source.ref.runId && resultsSourceId(ref) === source.sourceId;
    const manuscripts = new KernelManuscripts(materials.db, materials.projectId);
    const opinions = new KernelOpinions(materials.db, materials.projectId);
    const output: AnalysisUnitUses = { items: [], unavailable: 0 };
    let receipts: ReturnType<typeof adoptedReceipts> | undefined;
    const isolate = (read: () => void) => {
      try { read(); } catch (error) {
        if (!(error instanceof AgentFault || error instanceof KernelFault || error instanceof SyntaxError)) throw error;
        output.unavailable++;
      }
    };
    isolate(() => {
      for (const artifact of materials.registeredArtifacts()) {
        if (artifact.tombstone) continue;
        for (const revision of artifact.revisions) {
          const marker = revision.managedMaterial;
          if (!marker) continue;
          const location = { artifactId: artifact.id, revisionId: revision.id, current: artifact.activeRevisionId === revision.id };
          const manuscript = marker.manuscript, reply = marker.opinions;
          if (manuscript?.resultRefs.some(matches))
            isolate(() => { output.items.push(...manuscriptUses(materials, manuscripts, location, manuscript, matches)); });
          if (reply?.kind === "replies") isolate(() => {
            receipts ??= adoptedReceipts(materials);
            output.items.push(...replyUses(materials, manuscripts, opinions, location, reply, matches, receipts));
          });
        }
      }
    });
    output.items.sort((a, b) => Number(b.current) - Number(a.current) || a.title.localeCompare(b.title) || b.version - a.version);
    return output;
  }));
}
