import type { ManuscriptCitationDto, ManuscriptCitationReferenceIdDto, ManuscriptDocumentDto, ManuscriptReadDto, ManuscriptsDto } from "../../api/manuscript-dto.js";
import { manuscriptObjectNumbering, manuscriptObjectReferenceAnchor, manuscriptObjectReferenceLabel, manuscriptObjectReferencePattern, type ManuscriptObjectKind } from "../../api/manuscript-reference-display.js";

export function figureAssetPath(artifactId: string, revisionId: string) {
  return `figures/${artifactId}/${revisionId}/figure.svg`;
}

const markdownAlt = (value: string) => value.replace(/\\/g, "\\\\").replace(/\]/g, "\\]").replace(/\r?\n/g, " ");
const isEnglish = (language: string) => /^en(?:[-_]|$)/i.test(language);

/** The canonical read provides exact IDs for new citations. Old citations have
 * only a material identity; do not guess if that identity is ambiguous. */
export function manuscriptReferenceResolver(document: ManuscriptDocumentDto, projection: readonly ManuscriptCitationReferenceIdDto[] = [], projectionDocument: ManuscriptDocumentDto = document) {
  const references = new Map(document.references.map((reference) => [reference.id, reference]));
  const citationKey = (citation: ManuscriptCitationDto) => JSON.stringify([citation.manuscriptLocation.blockId, citation.sourceKey, citation.start, citation.end, citation.quote, citation.sourceRef.artifactId, citation.sourceRef.revisionId, citation.sourceRef.fragmentId]);
  const baselineBlocks = new Map(projectionDocument.sections.flatMap((section) => section.blocks.map((block) => [block.id, block] as const)));
  const projected = new Map<string, string | null>();
  for (const item of projection) {
    const citation = baselineBlocks.get(item.blockId)?.citations[item.citationIndex];
    if (!citation || citation.referenceId) continue;
    const key = citationKey(citation), previous = projected.get(key);
    projected.set(key, previous === undefined || previous === item.referenceId ? item.referenceId : null);
  }
  const explicit = new Set(document.sections.flatMap((section) => section.blocks.flatMap((block) => block.citations.flatMap((citation) => citation.referenceId ? [citation.referenceId] : []))));
  const byMaterial = new Map<string, ManuscriptDocumentDto["references"]>();
  for (const reference of document.references) {
    const key = `${reference.sourceRef.artifactId}\u001f${reference.sourceRef.revisionId}`;
    byMaterial.set(key, [...(byMaterial.get(key) ?? []), reference]);
  }
  return (citation: ManuscriptCitationDto) => {
    if (citation.referenceId) return references.get(citation.referenceId);
    const projectedId = projected.get(citationKey(citation));
    if (projectedId) return references.get(projectedId);
    if (projectedId === null) return undefined;
    const candidates = byMaterial.get(`${citation.sourceRef.artifactId}\u001f${citation.sourceRef.revisionId}`) ?? [];
    const historical = candidates.filter((reference) => !explicit.has(reference.id));
    return historical.length === 1 ? historical[0] : candidates.length === 1 ? candidates[0] : undefined;
  };
}

export function markdownFor(document: ManuscriptDocumentDto, projection: readonly ManuscriptCitationReferenceIdDto[] = [], projectionDocument: ManuscriptDocumentDto = document): string {
  const bibliographyNumber = new Map(document.references.map((reference, index) => [reference.id, index + 1]));
  const numbering = manuscriptObjectNumbering(document);
  const showObjects = document.sections.some(section => section.blocks.some(block => Boolean(block.tableTitle) || manuscriptObjectReferencePattern().test(block.text)));
  const referenceFor = manuscriptReferenceResolver(document, projection, projectionDocument);
  const references = document.references.map((reference, index) => {
    const authors = reference.authors.length ? reference.authors.join(", ") : "作者缺失 / Author metadata missing";
    const year = reference.year ?? "年份缺失 / Year metadata missing";
    const title = reference.title ?? "题名缺失 / Title metadata missing";
    const doi = reference.doi ?? "DOI 缺失 / DOI metadata missing";
    const access = reference.accessScope;
    const scope = access ? `访问范围 / Access scope: ${access.providedScope ?? "未说明 / not specified"}; read ${access.readState} (${access.readCharacters ?? "unknown"}/${access.suppliedCharacters ?? "unknown"} UTF-16 characters)${access.gaps.length ? `; gaps: ${access.gaps.join("; ")}` : ""}.` : "访问范围 / Access scope: unknown; this reference does not establish full-text access.";
    return `[${index + 1}] ${authors} (${year}). ${title}. ${doi}. 来源文件 / Source record: ${reference.sourceName}. 版本 / Exact version: ${reference.sourceRef.artifactId}@${reference.sourceRef.revisionId}. ${scope}`;
  }).join("\n\n");
  const hasReferencesSection = document.sections.some((section) => section.kind === "references");
  const sections = document.sections.map((section) => {
    const body = section.blocks.map((block) => {
      if (block.kind === "figure" && block.figureRef) {
        const label = numbering.get(block.id)?.label ?? "";
        const authorExplanation = block.figureAuthorExplanation ?? "";
        const explanation = authorExplanation.trim()
          ? `\n\n> ${isEnglish(document.language) ? "Author explanation (not assessed):" : "作者解释（未评估）："} ${authorExplanation}`
          : "";
        const caption = (block.figureCaption ?? "").replace(/\r?\n/g, " ");
        return `![${markdownAlt(block.figureAltText ?? "")}](${figureAssetPath(block.figureRef.artifactId, block.figureRef.revisionId)})\n\n**${label}.** ${caption}${explanation}\n\n> ${isEnglish(document.language) ? "Exact adopted figure revision:" : "确切已采纳图形版本："} ${block.figureRef.artifactId}@${block.figureRef.revisionId}`;
      }
      const status = block.updateStatus === "needs_calibration" || block.bindingStatus === "needs_calibration" ? "\n\n> [!CAUTION] 数值或来源语境待校准；作者文字已保留。" : block.updateStatus === "missing" || block.basis === "missing" ? "\n\n> [!NOTE] 待补：此处没有可用的已选来源或已执行结果。" : block.basis === "adopted_plan" ? "\n\n> 研究计划（已采纳设计；不代表已执行）。" : block.basis === "reproduction_report" ? "\n\n> 复现报告原文；请区分真实运行、事后对照、技术演示、未比较项与作者解释。" : block.basis === "hypothesis" || block.basis === "model_candidate" || block.basis === "author_claim" ? `\n\n> ${block.basis === "hypothesis" ? "待检验假设" : block.basis === "model_candidate" ? "模型候选，待作者采纳" : "作者主张"}。` : "";
      const citationMarks = block.citations.map((citation) => `[${bibliographyNumber.get(referenceFor(citation)?.id ?? "") ?? "?"}]`).join("");
      const sourceMarks = block.resultRefs.length ? `\n\n> 结果来源：${block.resultRefs.map((ref) => `${ref.sourceKind}/${ref.runId}/${ref.jobAttemptId} · ${ref.output.name} (${ref.output.digest.slice(0, 12)})`).join("；")}` : "";
      const body = block.text.replace(manuscriptObjectReferencePattern(), (_token, rawKind: string, blockId: string) => {
        const kind = rawKind as ManuscriptObjectKind, target = { kind, blockId }, label = manuscriptObjectReferenceLabel(numbering, target, document.language);
        return numbering.get(blockId)?.kind === kind ? `[${label}](#${manuscriptObjectReferenceAnchor(target)})` : label;
      });
      const title = block.kind === "table" && showObjects ? `**${numbering.get(block.id)?.label ?? ""}${block.tableTitle ? `. ${block.tableTitle}` : ""}**\n\n` : "";
      return `${title}${body}${citationMarks}${status}${sourceMarks}`;
    }).filter(Boolean);
    if (section.kind === "references" && references.length > 0) body.push(references);
    return `## ${section.title}${body.length ? `\n\n${body.join("\n\n")}` : ""}`;
  }).join("\n\n");
  const autoReferences = references.length > 0 && !hasReferencesSection ? `\n\n## Required citation records (generated from cited sources)\n\n${references}` : "";
  return `# ${document.title}\n\n${sections}${autoReferences}\n`;
}

export function withManuscriptDraftHead(catalog: ManuscriptsDto, projection: ManuscriptReadDto): ManuscriptsDto {
  const { manuscript } = projection;
  return {
    ...catalog,
    manuscripts: catalog.manuscripts.map((summary) => summary.manuscriptId !== manuscript.manuscriptId ? summary : {
      ...summary,
      title: manuscript.title,
      language: manuscript.language,
      draftId: manuscript.draftId,
      version: manuscript.version,
      draftIds: summary.draftIds.includes(manuscript.draftId) ? summary.draftIds : [...summary.draftIds, manuscript.draftId],
      adoption: projection.adoption,
      pendingReview: projection.pendingReview,
    }),
  };
}
