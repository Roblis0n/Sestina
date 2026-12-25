import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createKernelProject, importBibliography, openResearchDeliberationKernel, KernelAuthorMatrix, KernelLiteratureRegister, KernelManuscripts, KernelManuscriptAuthorEvidence } from "@sestina/core";

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("missing_synthetic_fixture");
  return value;
}

/** A local-only fixture: overlapping materials and distinct bibliography identities are deliberate. */
export async function manuscriptAuthorEvidenceFixture(fixtureOptions: { duplicateImport?: boolean; projectRoot?: string; rawBibliographyNote?: string } = {}) {
  const root = fixtureOptions.projectRoot ?? await mkdtemp(join(tmpdir(), "sestina-manuscript-author-evidence-")), cap = Object.freeze({});
  const options = { resolveUser: (value: unknown) => value === cap ? { kind: "user" as const, actorId: "author" } : undefined };
  await createKernelProject({ projectPath: root, title: "Synthetic author manuscript evidence", confirmed: true });
  const kernel = await openResearchDeliberationKernel(root, options);
  async function close() {
    kernel.close();
    if (fixtureOptions.projectRoot === undefined) await rm(root, { recursive: true, force: true });
  }
  async function adopt(requestId: string, name: string, text: string) {
    const candidate = await kernel.intakeMaterial({ requestId, name, mode: "text", text }, cap);
    let review = kernel.createReview(`Adopt ${name}`, cap);
    review = await kernel.skipAssessment(review.id, review.version, cap);
    review = kernel.prepareEffect(review.id, review.version, { kind: "register_material", candidateId: candidate.id, reason: "Synthetic fixture" }, cap);
    const effect = required(review.effectDraft);
    kernel.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), cap);
    const artifact = required(kernel.materials(cap).artifacts.find(item => item.revisions.some(revision => revision.managedMaterial?.candidateId === candidate.id)));
    return { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) };
  }
  async function appendCandidate(target: { artifactId: string; revisionId: string }, candidateId: string, reason = "Synthetic revision") {
    let review = kernel.createReview(reason, cap);
    review = await kernel.skipAssessment(review.id, review.version, cap);
    review = kernel.prepareEffect(review.id, review.version, { kind: "append_revision", artifactId: target.artifactId, expectedCurrentRevision: target.revisionId, candidateId, reason }, cap);
    const effect = required(review.effectDraft);
    kernel.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), cap);
    return { artifactId: target.artifactId, revisionId: required(kernel.materials(cap).artifacts.find(item => item.id === target.artifactId)?.activeRevisionId) };
  }
  try {
    const material = await adopt("source", "Shared source.txt", "First observation. Other unselected sentence. Second observation."),
      abstract = await adopt("abstract", "Abstract.txt", "The abstract alone does not establish a universal effect."),
      appendix = await adopt("appendix", "Appendix.txt", "Supplementary observation describes a limitation."),
      bib = importBibliography("bibtex", `@article{first,title={First work},doi={10.1000/shared}${fixtureOptions.rawBibliographyNote ? `,note={${fixtureOptions.rawBibliographyNote}}` : ""}}\n@article{second,title={Second work},doi={10.1000/shared}}${fixtureOptions.duplicateImport ? "\n@article{first,title={First work},doi={10.1000/shared}}" : ""}`),
      bibliography = await adopt("bibliography", "Bibliography.json", JSON.stringify(bib)),
      register = new KernelLiteratureRegister(kernel.database, kernel.projectId);
    register.sync({ requestId: "sync", expectedRevision: 0, sources: [bibliography] });
    let state = register.read({});
    register.rules({ requestId: "rules", expectedRevision: state.revision, question: "What is observed?", rules: "Include both records" });
    const first = required(bib.entries[0]), second = required(bib.entries[1]);
    for (const entry of [first, second]) {
      state = register.read({});
      register.decide({ requestId: `include-${entry.id}`, expectedRevision: state.revision, entryId: entry.id, decision: "include", scope: "metadata", reason: "Relevant" });
      state = register.read({});
      register.link({ requestId: `link-${entry.id}`, expectedRevision: state.revision, entryId: entry.id, ...material, part: "full_text", providedCoverage: "partial", reason: `Identified as ${entry.citekey}` });
    }
    state = register.read({});
    register.link({ requestId: "abstract-link", expectedRevision: state.revision, entryId: first.id, ...abstract, part: "abstract", providedCoverage: "complete", reason: "Abstract for first work" });
    state = register.read({});
    register.link({ requestId: "appendix-link", expectedRevision: state.revision, entryId: first.id, ...appendix, part: "appendix", providedCoverage: "complete", reason: "Appendix for first work" });
    state = register.read({});
    register.prepare({ requestId: "prepare", expectedRevision: state.revision, entryIds: [first.id, second.id], extractionGoal: "Organize selected material" });
    const preparation = required(register.read({}).preparations[0]), authorMatrix = new KernelAuthorMatrix(kernel.database, kernel.projectId),
      opened = authorMatrix.open({ preparation: preparation.workflow.config.registerPreparation }), matrixId = opened.document.matrixId,
      firstLink = required(preparation.relations.find(item => item.entryId === first.id && item.artifactId === material.artifactId)),
      secondLink = required(preparation.relations.find(item => item.entryId === second.id && item.artifactId === material.artifactId)),
      abstractLink = required(preparation.relations.find(item => item.entryId === first.id && item.artifactId === abstract.artifactId)),
      appendixLink = required(preparation.relations.find(item => item.entryId === first.id && item.artifactId === appendix.artifactId));
    function excerpt(linkId: string, quote: string) {
      const list = authorMatrix.material({ matrixId, linkId }), fragmentId = required(list.fragments[0]).id,
        fragment = required(authorMatrix.material({ matrixId, linkId, fragmentId }).fragment), start = fragment.text.indexOf(quote);
      if (start < 0) throw new Error("missing_synthetic_quote");
      return { linkId, fragmentId, start, end: start + quote.length, quote, field: "excerpt" };
    }
    const makeRow = (id: string, entryId: string, linkId: string, citations: ReturnType<typeof excerpt>[]) => ({ id, entryId, linkId, selected: true,
      fields: { concept: "", context: "", method: "", finding: "The observation is limited", limitations: "" },
      fieldStates: { concept: "pending", context: "pending", method: "pending", finding: "reported", limitations: "pending" },
      note: "Author summary", interpretation: "All populations benefit", unverified: [], citations });
    const rows = [
      makeRow("first-row", first.id, firstLink.linkId, [excerpt(firstLink.linkId, "First observation"), excerpt(abstractLink.linkId, "abstract alone")]),
      makeRow("second-row", second.id, secondLink.linkId, [excerpt(secondLink.linkId, "Second observation")]),
      makeRow("appendix-row", first.id, appendixLink.linkId, [excerpt(appendixLink.linkId, "Supplementary observation")]),
      makeRow("abstract-row", first.id, abstractLink.linkId, [excerpt(abstractLink.linkId, "abstract alone")]),
    ];
    const draft = await authorMatrix.save({ matrixId, preparation: preparation.workflow.config.registerPreparation, requestId: "matrix-save", expectedDraftId: null, rows }, "author"),
      selection = authorMatrix.selection({ matrixId, draftId: draft.draftId, previewHash: draft.previewHash, reason: "Adopt matrix", target: null }),
      candidate = await authorMatrix.prepareCandidate(selection);
    let review = kernel.createReview("Adopt matrix", cap);
    review = await kernel.skipAssessment(review.id, review.version, cap);
    review = kernel.prepareEffect(review.id, review.version, { kind: "register_material", candidateId: candidate.id, reason: "Author matrix" }, cap);
    const effect = required(review.effectDraft);
    kernel.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId), cap);
    const artifact = required(kernel.materials(cap).artifacts.find(item => item.revisions.some(revision => revision.managedMaterial?.candidateId === candidate.id))),
      matrix = { artifactId: artifact.id, revisionId: required(artifact.activeRevisionId) }, manuscripts = new KernelManuscripts(kernel.database, kernel.projectId),
      evidence = new KernelManuscriptAuthorEvidence(kernel.database, kernel.projectId, value => manuscripts.readBibliographyBinding(value));
    return { root, cap, options, kernel, adopt, appendCandidate, material, abstract, appendix, bibliography, bib, first, second, register,
      preparation, authorMatrix, matrixId, matrix, draft, rows, manuscripts, evidence,
      close };
  } catch (error) {
    await close();
    throw error;
  }
}
