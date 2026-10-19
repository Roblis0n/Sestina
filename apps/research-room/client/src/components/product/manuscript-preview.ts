import type { ManuscriptDocumentDto, ManuscriptReadDto, ManuscriptsDto } from "../../api/manuscript-dto.js";

export function markdownFor(document: ManuscriptDocumentDto): string {
  const bibliographyNumber = new Map(document.references.map((reference, index) => [`${reference.sourceRef.artifactId}:${reference.sourceRef.revisionId}`, index + 1]));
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
      const status = block.updateStatus === "needs_calibration" || block.bindingStatus === "needs_calibration" ? "\n\n> [!CAUTION] 数值或来源语境待校准；作者文字已保留。" : block.updateStatus === "missing" || block.basis === "missing" ? "\n\n> [!NOTE] 待补：此处没有可用的已选来源或已执行结果。" : block.basis === "adopted_plan" ? "\n\n> 研究计划（已采纳设计；不代表已执行）。" : block.basis === "reproduction_report" ? "\n\n> 复现报告原文；请区分真实运行、事后对照、技术演示、未比较项与作者解释。" : block.basis === "hypothesis" || block.basis === "model_candidate" || block.basis === "author_claim" ? `\n\n> ${block.basis === "hypothesis" ? "待检验假设" : block.basis === "model_candidate" ? "模型候选，待作者采纳" : "作者主张"}。` : "";
      const citationMarks = block.citations.map((citation) => `[${bibliographyNumber.get(`${citation.sourceRef.artifactId}:${citation.sourceRef.revisionId}`) ?? "?"}]`).join("");
      const sourceMarks = block.resultRefs.length ? `\n\n> 结果来源：${block.resultRefs.map((ref) => `${ref.sourceKind}/${ref.runId}/${ref.jobAttemptId} · ${ref.output.name} (${ref.output.digest.slice(0, 12)})`).join("；")}` : "";
      return `${block.text}${citationMarks}${status}${sourceMarks}`;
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
