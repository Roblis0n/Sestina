import {
  agentFail, agentId, kernelHash, kernelId, kernelRecord, kernelSha, kernelText, manuscriptBibliographyReferenceId,
  type AuthorMatrixCitation, type AuthorMatrixDocument, type AuthorMatrixRow,
  type BibliographyBinding, type BibliographyEntry, type BibliographyManuscriptProjection,
  type ManuscriptCitation, type ManuscriptReference,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelAuthorMatrix } from "./kernel-author-matrix.js";
import { KernelMaterials, withMaterialVerificationScope } from "./kernel-materials.js";

type BibliographyResolver = (input: unknown) => {
  binding: BibliographyBinding;
  projection: BibliographyManuscriptProjection;
  entry: BibliographyEntry;
};

/** A selectable excerpt identity is bound to its complete persisted row citation. */
export const authorEvidenceExcerptKey = (citation: AuthorMatrixCitation) => kernelHash(citation);

/**
 * Resolve the author's explicit selections from an adopted matrix. Neither the
 * paragraph text nor a renderer-supplied quote can establish source authority.
 */
export class KernelManuscriptAuthorEvidence {
  readonly matrix: KernelAuthorMatrix;
  readonly materials: KernelMaterials;

  constructor(readonly db: StorageDatabase, readonly projectId: string, readonly bibliography: BibliographyResolver) {
    this.matrix = new KernelAuthorMatrix(db, projectId);
    this.materials = new KernelMaterials(db, projectId);
  }

  private matrixRef(input: unknown) {
    const ref = kernelRecord(input, ["artifactId", "revisionId"]);
    kernelId(ref.artifactId, "rart_"); kernelId(ref.revisionId, "rrev_");
    return { artifactId: ref.artifactId, revisionId: ref.revisionId };
  }

  private excerpt(doc: AuthorMatrixDocument, row: AuthorMatrixRow, citation: AuthorMatrixCitation, reason: string) {
    const snapshot = doc.preparations.find(item => kernelHash(item.reference) === kernelHash(row.sourcePreparation)) ?? agentFail("corrupt_state"),
      link = snapshot.preparation.links.find(item => item.id === citation.linkId) ?? agentFail("relation_mismatch");
    if (link.entryId !== row.entryId || link.binding.entryId !== row.entryId || link.artifactId !== citation.sourceRef.artifactId ||
      link.revisionId !== citation.sourceRef.revisionId || !link.fragmentIds.includes(citation.sourceRef.fragmentId)) agentFail("relation_mismatch");
    const exact = this.materials.read({ artifactId: link.artifactId, revisionId: link.revisionId, fragmentId: citation.sourceRef.fragmentId });
    if (!exact.sourceRef || kernelHash(exact.sourceRef) !== kernelHash(citation.sourceRef) || exact.material.original.digest !== link.originalDigest ||
      exact.material.parsed.digest !== link.parsedDigest || exact.material.privacyVersion !== link.permissionVersion ||
      exact.material.availability !== link.availability || kernelHash(exact.material.gaps) !== kernelHash(link.gaps)) agentFail("source_changed");
    if (citation.start < 0 || citation.end <= citation.start || citation.end > exact.text.length ||
      exact.text.slice(citation.start, citation.end) !== citation.quote || citation.end - citation.start !== citation.quote.length ||
      !citation.quote.isWellFormed() || citation.locator.start !== citation.sourceRef.locator.start + citation.start ||
      citation.locator.end !== citation.sourceRef.locator.start + citation.end) agentFail("quote_mismatch");
    const source = this.materials.read({ artifactId: link.binding.artifactId, revisionId: link.binding.revisionId });
    let bundle: { inputDigest?: unknown };
    try { bundle = JSON.parse(source.text) as { inputDigest?: unknown }; } catch { return agentFail("corrupt_state"); }
    if (source.material.candidateId !== link.binding.candidateId || bundle.inputDigest !== link.binding.batchDigest) agentFail("source_changed");
    const bibliography = this.bibliography({ schemaVersion: "1.0.0", artifactId: link.binding.artifactId, revisionId: link.binding.revisionId,
      adoptionReceiptId: link.binding.receiptId, entryId: link.binding.entryId, entryDigest: link.binding.entryDigest,
      projectionVersion: "1.0.0", confirmationReason: reason });
    const supplied = snapshot.preparation.workflow.config.materials.find(item => item.artifactId === link.artifactId && item.revisionId === link.revisionId) ?? agentFail("corrupt_state");
    return {
      excerptKey: authorEvidenceExcerptKey(citation), field: citation.field, linkId: link.id,
      sourceKey: citation.sourceKey, start: citation.start, end: citation.end, quote: citation.quote,
      sourceRef: citation.sourceRef, locator: citation.locator, sourceName: exact.material.name,
      relation: { part: link.part, providedCoverage: link.providedCoverage, providedScope: supplied.providedScope, reason: link.reason },
      availability: link.availability, gaps: [...link.gaps],
      bibliography: { binding: bibliography.binding, projection: bibliography.projection },
      dependencyCandidateIds: [exact.material.candidateId, source.material.candidateId],
    };
  }

  /** List all accepted versions, including historical versions, without trusting draft matrices. */
  list() {
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const versions: { artifactId: string; revisionId: string; matrixId: string; title: string; current: boolean; available: boolean }[] = [];
      for (const artifact of this.materials.list().artifacts) for (const revision of artifact.revisions) {
        const marker = revision.managedMaterial?.authorMatrix;
        if (!marker) continue;
        let available = false;
        try { this.matrix.matrix({ artifactId: artifact.id, revisionId: revision.id }); available = true; } catch { /* Display unavailable history without exposing its contents. */ }
        versions.push({ artifactId: artifact.id, revisionId: revision.id, matrixId: marker.matrixId, title: artifact.title,
          current: artifact.activeRevisionId === revision.id, available });
      }
      return { versions };
    });
  }

  choices(input: unknown) {
    const request = kernelRecord(input, ["matrix"]), matrix = this.matrixRef(request.matrix);
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const adopted = this.matrix.matrix(matrix), states = new Map(adopted.dependencyStates.map(item => [item.rowId, item.state]));
      const rows = adopted.doc.rows.filter(row => row.selected).map(row => ({
        rowId: row.id, entryId: row.entryId, fields: row.fields, fieldStates: row.fieldStates,
        note: row.note, interpretation: row.interpretation, unverified: row.unverified,
        state: states.get(row.id) ?? "unavailable", rowDigest: kernelHash(row),
        // These choices are presented for selection only; none is inserted by opening this view.
        excerpts: row.citations.map(citation => {
          const snapshot = adopted.doc.preparations.find(item => kernelHash(item.reference) === kernelHash(row.sourcePreparation)) ?? agentFail("corrupt_state"),
            link = snapshot.preparation.links.find(item => item.id === citation.linkId) ?? agentFail("relation_mismatch");
          return this.excerpt(adopted.doc, row, citation, link.reason);
        }),
      }));
      return { matrix, matrixId: adopted.doc.matrixId, receiptId: adopted.receiptId, reviewId: adopted.reviewId,
        newerRevisionId: adopted.source.newerRevisionId, rows };
    });
  }

  resolve(input: unknown) {
    const request = kernelRecord(input, ["matrix", "rowId", "excerptKeys", "reason"]), matrix = this.matrixRef(request.matrix);
    agentId(request.rowId); kernelText(request.reason, 2048);
    if (!Array.isArray(request.excerptKeys) || request.excerptKeys.length < 1 || request.excerptKeys.length > 64 ||
      new Set(request.excerptKeys).size !== request.excerptKeys.length) agentFail("invalid_record");
    const keys = request.excerptKeys.map(key => { kernelSha(key); return key; }), reason = request.reason;
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const adopted = this.matrix.matrix(matrix), row = adopted.doc.rows.find(item => item.id === request.rowId && item.selected) ?? agentFail("relation_mismatch"),
        state = adopted.dependencyStates.find(item => item.rowId === row.id)?.state ?? "unavailable";
      if (state === "unavailable") agentFail("source_missing");
      const citations = new Map(row.citations.map(citation => [authorEvidenceExcerptKey(citation), citation]));
      if (citations.size !== row.citations.length) agentFail("corrupt_state");
      const excerpts = keys.map(key => this.excerpt(adopted.doc, row, citations.get(key) ?? agentFail("relation_mismatch"), reason));
      return { matrix, matrixId: adopted.doc.matrixId, matrixReceiptId: adopted.receiptId, matrixReviewId: adopted.reviewId,
        newerRevisionId: adopted.source.newerRevisionId, rowId: row.id, rowDigest: kernelHash(row),
        sourcePreparation: row.sourcePreparation, entryId: row.entryId, state, reason,
        fields: row.fields, fieldStates: row.fieldStates, note: row.note, interpretation: row.interpretation, unverified: row.unverified,
        excerpts, dependencyCandidateIds: [...new Set([adopted.source.material.candidateId, ...excerpts.flatMap(item => item.dependencyCandidateIds)])] };
    });
  }

  /** Recheck a persisted citation against its selected row, source and bibliography. */
  validatePersisted(citation: ManuscriptCitation, reference: ManuscriptReference) {
    const proof = citation.authorEvidence, binding = reference.bibliographyBinding;
    if (!proof || !binding || !reference.bibliographyProjection || citation.referenceId !== reference.id ||
      reference.id !== manuscriptBibliographyReferenceId(binding)) agentFail("relation_mismatch");
    const resolved = this.resolve({ matrix: proof.matrixRef, rowId: proof.rowId, excerptKeys: [proof.excerptKey], reason: proof.confirmationReason }),
      excerpt = resolved.excerpts[0] ?? agentFail("relation_mismatch");
    const source = { sourceKey: citation.sourceKey, start: citation.start, end: citation.end, quote: citation.quote, sourceRef: citation.sourceRef, locator: citation.locator },
      expectedSource = { sourceKey: excerpt.sourceKey, start: excerpt.start, end: excerpt.end, quote: excerpt.quote, sourceRef: excerpt.sourceRef, locator: excerpt.locator },
      { confirmationReason: _savedReason, ...savedBindingIdentity } = binding,
      { confirmationReason: _excerptReason, ...excerptBindingIdentity } = excerpt.bibliography.binding;
    void _savedReason; void _excerptReason;
    if (kernelHash(source) !== kernelHash(expectedSource) ||
      proof.adoptionReceiptId !== resolved.matrixReceiptId || proof.rowDigest !== resolved.rowDigest || proof.linkId !== excerpt.linkId ||
      proof.relationReason !== excerpt.relation.reason || proof.providedScope !== excerpt.relation.providedScope || proof.materialPart !== excerpt.relation.part ||
      proof.providedCoverage !== excerpt.relation.providedCoverage || kernelHash(proof.gaps) !== kernelHash(excerpt.gaps) ||
      kernelHash(savedBindingIdentity) !== kernelHash(excerptBindingIdentity) || kernelHash(reference.bibliographyProjection) !== kernelHash(excerpt.bibliography.projection)) agentFail("relation_mismatch");
    return resolved;
  }
}
