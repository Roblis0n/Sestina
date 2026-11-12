import { createHash } from "node:crypto";
import {
  agentFail, agentId, buildResultsBindings, exportBibliography, kernelBytesHash, kernelHash, kernelRecord, manuscriptCitationReferenceId, manuscriptFigureAssetPaths, manuscriptReferenceId, renderManuscriptMarkdown,
  manuscriptBlockDigest, type BibliographyBinding, type BibliographyEntry, type BibliographyFormat, type BibliographyManuscriptProjection,
  type ManuscriptBlock, type ManuscriptCitation, type MaterialSourceRef, type ResultsSourceRef,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelManuscripts } from "./kernel-manuscripts.js";
import { KernelAuthorMatrix } from "./kernel-author-matrix.js";
import { KernelMaterials, withMaterialVerificationScope } from "./kernel-materials.js";
import { KernelRuns } from "./kernel-runs.js";
import { KernelOpinions } from "./kernel-opinions.js";
import { resolveResultsSource } from "./kernel-results.js";
import { createManuscriptArchive, type ManuscriptHandoffFile } from "./manuscript-archive.js";
import { createManuscriptMarkdownReflowManifest, decorateManuscriptHandoffMarkdown, wrapManuscriptHandoffBlock } from "./manuscript-external-format.js";

export type ManuscriptHandoffAttachment =
  | { kind: "run_candidate"; runId: string; candidateId: string }
  | { kind: "material"; artifactId: string; revisionId: string }
  | { kind: "bibliography"; artifactId: string; revisionId: string; entryIds: string[]; format: BibliographyFormat };
export interface ManuscriptHandoffChoice {
  key: string;
  selection: ManuscriptHandoffAttachment;
  name: string;
  bytes: number;
  digest: string;
  relation: string;
}
export interface ManuscriptHandoffPreview {
  previewHash: string;
  manuscriptId: string;
  draftId: string;
  artifactId: string;
  revisionId: string;
  files: ManuscriptHandoffFile[];
  figureAssets: ManuscriptHandoffFigureAsset[];
  choices: ManuscriptHandoffChoice[];
  bibliographyRecords: ManuscriptHandoffBibliographyRecord[];
  issues: string[];
  excluded: string[];
  canRerun: false;
  revisionDelivery?: Omit<ReturnType<KernelOpinions["deliverySelection"]>, "replyText" | "matrixMarkdown" | "matrixJson" | "reportFiles">;
}
export interface ManuscriptHandoffFigureAsset {
  figureRef: { artifactId: string; revisionId: string };
  figureId: string;
  title: string;
  blockIds: string[];
  files: { path: string; mimeType: string; encoding: "utf8" | "base64"; digest: string; bytes: number }[];
}
export interface ManuscriptHandoffBibliographyRecord {
  referenceId: string;
  citationNumber: number;
  sourceRef: MaterialSourceRef;
  sourceName: string;
  binding: BibliographyBinding | null;
  projection: BibliographyManuscriptProjection | null;
  missingFields: string[];
  identityStatus: "researcher_confirmed" | "unbound";
  contentSupport: "not_established";
}
function attachment(input: unknown): ManuscriptHandoffAttachment {
  const v = kernelRecord(input, ["kind", "runId", "candidateId", "artifactId", "revisionId", "entryIds", "format"]);
  if (v.kind === "run_candidate" && v.artifactId === undefined && v.revisionId === undefined && v.entryIds === undefined && v.format === undefined) {
    agentId(v.runId); agentId(v.candidateId);
    return { kind: v.kind, runId: v.runId, candidateId: v.candidateId };
  }
  if (v.kind === "material" && v.runId === undefined && v.candidateId === undefined && v.entryIds === undefined && v.format === undefined) {
    agentId(v.artifactId); agentId(v.revisionId);
    return { kind: v.kind, artifactId: v.artifactId, revisionId: v.revisionId };
  }
  if (v.kind === "bibliography" && v.runId === undefined && v.candidateId === undefined) {
    const bibliography = kernelRecord(input, ["kind", "artifactId", "revisionId", "entryIds", "format"]);
    agentId(bibliography.artifactId); agentId(bibliography.revisionId);
    if (!Array.isArray(bibliography.entryIds) || bibliography.entryIds.length < 1 || bibliography.entryIds.length > 4096 ||
      !["bibtex", "ris", "csl-json"].includes(String(bibliography.format))) agentFail("invalid_record");
    const entryIds = bibliography.entryIds.map(entryId => { agentId(entryId); return entryId; });
    if (new Set(entryIds).size !== entryIds.length) agentFail("invalid_record");
    return { kind: "bibliography", artifactId: bibliography.artifactId, revisionId: bibliography.revisionId,
      entryIds, format: bibliography.format as BibliographyFormat };
  }
  return agentFail("invalid_record");
}
function file(name: string, text: string): ManuscriptHandoffFile {
  const lower = name.toLocaleLowerCase("en-US"), mimeType = lower.endsWith(".json") ? "application/json" :
    lower.endsWith(".md") ? "text/markdown" : lower.endsWith(".svg") ? "image/svg+xml" : "text/plain";
  return { name, encoding: "utf8", mimeType, text, digest: kernelBytesHash(text), bytes: Buffer.byteLength(text) };
}
function binaryFile(name: string, base64: string, digest: string, bytes: number, mimeType: string): ManuscriptHandoffFile {
  const actual = Buffer.from(base64, "base64");
  if (actual.toString("base64") !== base64 || actual.byteLength !== bytes || createHash("sha256").update(actual).digest("hex") !== digest) agentFail("source_changed");
  return { name, encoding: "base64", mimeType, base64, digest, bytes };
}
function bibliographyFormatLabel(format: BibliographyFormat) {
  return format === "bibtex" ? "BibTeX" : format === "ris" ? "RIS" : "CSL JSON";
}

/** A selected dependency is a relationship, never an implicit file-copy grant. */
export class KernelManuscriptHandoff {
  readonly manuscripts: KernelManuscripts;
  readonly materials: KernelMaterials;
  readonly runs: KernelRuns;
  constructor(readonly db: StorageDatabase, readonly projectId: string) {
    this.manuscripts = new KernelManuscripts(db, projectId);
    this.materials = new KernelMaterials(db, projectId);
    this.runs = new KernelRuns(db, projectId);
  }
  preview(input: unknown): ManuscriptHandoffPreview {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.previewInVerificationScope(input));
  }
  private previewInVerificationScope(input: unknown): ManuscriptHandoffPreview {
    const v = kernelRecord(input, ["manuscriptId", "draftId", "artifactId", "revisionId", "attachments", "revisionDelivery"]);
    for (const key of ["manuscriptId", "draftId", "artifactId", "revisionId"]) agentId(v[key]);
    if (!Array.isArray(v.attachments) || v.attachments.length > 128) agentFail("invalid_record");
    const selected = v.attachments.map(attachment);
    if (new Set(selected.map(kernelHash)).size !== selected.length) agentFail("invalid_record");
    const read = this.manuscripts.read({ manuscriptId: v.manuscriptId, draftId: v.draftId });
    const adoption = read.adoption;
    if (!adoption || adoption.artifactId !== v.artifactId || adoption.revisionId !== v.revisionId)
      agentFail("authority_required");
    const adopted = this.materials.read({ artifactId: adoption.artifactId, revisionId: adoption.revisionId });
    if (adopted.text !== read.markdown) agentFail("result_unproven");
    this.manuscripts.validateMaterial(adopted.material);
    const exportProjection = this.manuscripts.exportProjection({ manuscriptId: v.manuscriptId, draftId: v.draftId,
      artifactId: adoption.artifactId, revisionId: adoption.revisionId });
    const document = read.manuscript, canonicalMarkdown = renderManuscriptMarkdown(document);
    if (canonicalMarkdown !== read.markdown) agentFail("result_unproven");
    const anchoredMarkdown = renderManuscriptMarkdown(document, { includeOlsSourceStatus: true, wrapBlock: block => wrapManuscriptHandoffBlock(block, exportProjection) });
    const handoffMarkdown = decorateManuscriptHandoffMarkdown(anchoredMarkdown, exportProjection);
    const reflowManifest = createManuscriptMarkdownReflowManifest(exportProjection);
    const blocks = document.sections.flatMap(section => section.blocks);
    const derivedBlocks = new Map<string, { draftId: string; sectionId: string; block: ManuscriptBlock; blockDigest: string }>();
    const collectDependencies = (block: ManuscriptBlock) => {
      for (const dependency of block.derivedFromBlocks ?? []) {
        const key = `${dependency.draftId}:${dependency.blockId}`;
        if (derivedBlocks.has(key)) continue;
        const ancestor = this.manuscripts.read({ manuscriptId: document.manuscriptId, draftId: dependency.draftId }).manuscript;
        const section = ancestor.sections.find(item => item.blocks.some(item => item.id === dependency.blockId));
        const origin = section?.blocks.find(item => item.id === dependency.blockId);
        if (!section || !origin || derivedBlocks.size >= 4096) agentFail("relation_mismatch");
        const sourceRefs = new Map([...origin.sourceRefs, ...origin.citations.map(citation => citation.sourceRef)].map(ref => [kernelHash(ref), ref]));
        const digest = manuscriptBlockDigest({ id: origin.id, sectionId: section.id, heading: section.title, kind: origin.kind, basis: origin.basis, text: origin.text, sourceRefs: [...sourceRefs.values()], resultRefs: origin.resultRefs, bindingRefs: origin.bindings.map(({ id, sourceId }) => ({ id, sourceId })) });
        if (digest !== dependency.blockDigest) agentFail("manuscript_binding_changed");
        derivedBlocks.set(key, { draftId: ancestor.draftId, sectionId: section.id, block: origin, blockDigest: digest });
        collectDependencies(origin);
      }
    };
    blocks.forEach(collectDependencies);
    const evidenceBlocks = [...blocks, ...[...derivedBlocks.values()].map(item => item.block)];
    const refs = new Map<string, ResultsSourceRef>();
    const sources = new Map<string, MaterialSourceRef>();
    for (const block of evidenceBlocks) {
      for (const ref of block.resultRefs) refs.set(kernelHash(ref), ref);
      for (const ref of block.sourceRefs) sources.set(kernelHash(ref), ref);
      for (const citation of block.citations) sources.set(kernelHash(citation.sourceRef), citation.sourceRef);
      for (const remap of block.citationRemaps ?? []) for (const citation of [remap.from, remap.to]) sources.set(kernelHash(citation.sourceRef), citation.sourceRef);
    }
    const projections = [...refs.values()].map(ref => resolveResultsSource(this.runs, ref));
    const environmentKeys = new Set(["runtime", "version", "python", "node", "platform", "arch", "architecture", "dependencies", "network", "profile", "isolationProfileDigest", "runtimeExecutableDigest", "runtimeIdentityDigest", "inputRepresentation", "outputInterface", "outputSlots", "subprocesses", "temporaryFiles", "writableDiskBytes", "planId"]);
    const executionRecords = [...refs.values()].map(ref => {
      const job = this.runs.repository.record(ref.runId, "attempt", ref.jobAttemptId) ?? agentFail("result_unproven");
      const observation = kernelRecord(job.payload.result, ["outcome", "manifest", "elapsedMs"]);
      const manifest = observation.manifest as { status: string; identity: { backend: string; codeDigest: string; environment: Record<string, string>; method: {version:string}; preparation?:{version:string;confirmationDigest:string;sourceDigest:string;snapshotDigest:string}; inputSnapshotDigest?:string; inputs:unknown[] } };
      if (kernelHash(observation.manifest) !== ref.manifestDigest) agentFail("result_unproven");
      return { runId: ref.runId, jobAttemptId: ref.jobAttemptId, ownerTaskId: ref.ownerTaskId, ownerAgentId: ref.ownerAgentId,
        executionIdentity: ref.executionIdentity, manifestDigest: ref.manifestDigest, status: manifest.status,
        backend: manifest.identity.backend, codeDigest: manifest.identity.codeDigest,
        ...(manifest.identity.preparation ? {methodVersion:manifest.identity.method.version,preparation:manifest.identity.preparation,inputSnapshotDigest:manifest.identity.inputSnapshotDigest,inputs:manifest.identity.inputs} : {}),
        environment: Object.fromEntries(Object.entries(manifest.identity.environment).filter(([key]) => environmentKeys.has(key))),
        omittedEnvironmentFields: Object.keys(manifest.identity.environment).filter(key => !environmentKeys.has(key)),
        environmentCompleteness: "Only existing allowlisted runtime facts are included; independent execution conditions remain unestablished." };
    });
    for (const block of evidenceBlocks) {
      for (const citation of [...block.citations, ...(block.citationRemaps ?? []).flatMap(remap => [remap.from, remap.to])]) {
        const source = this.materials.read({ artifactId: citation.sourceRef.artifactId, revisionId: citation.sourceRef.revisionId, fragmentId: citation.sourceRef.fragmentId });
        if (source.text.slice(citation.start, citation.end) !== citation.quote ||
          citation.locator.start !== citation.sourceRef.locator.start + citation.start ||
          citation.locator.end !== citation.sourceRef.locator.start + citation.end) agentFail("citation_source_mismatch");
      }
    }
    for (const block of blocks) for (const binding of block.bindings) {
      const projection = projections.find(p => p.sourceId === binding.sourceId) ?? agentFail("result_unproven");
      const actual = buildResultsBindings(projection, [binding.metric], binding.group === null ? [] : [binding.group], binding.groupKind === "missing").find(b => b.id === binding.id);
      if (!actual || kernelHash(actual) !== kernelHash(binding)) agentFail("result_unproven");
    }
    const sourceIndex = [...sources.values()].map(ref => {
      const source = this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId, fragmentId: ref.fragmentId });
      if (!source.sourceRef || kernelHash(source.sourceRef) !== kernelHash(ref)) agentFail("source_changed");
      const original = selected.find(selection => selection.kind === "material" && selection.artifactId === ref.artifactId && selection.revisionId === ref.revisionId);
      return { ref, name: source.material.name, newerRevisionId: source.newerRevisionId, availability: source.material.availability,
        gaps: source.material.gaps, originalFileIncluded: Boolean(original),
        originalFilePath: original ? `附件/${kernelHash(original).slice(0, 16)}/${source.material.name}` : null };
    });
    const citedReferenceIds = new Set(blocks.flatMap(block => [
      ...block.citations.map(manuscriptCitationReferenceId),
      ...(block.citationRemaps ?? []).flatMap(remap => [manuscriptReferenceId(remap.from.sourceRef), manuscriptReferenceId(remap.to.sourceRef)]),
    ]));
    const bibliographyGroups = new Map<string, { artifactId: string; revisionId: string; entries: BibliographyEntry[] }>();
    for (const reference of document.references) {
      const binding = reference.bibliographyBinding;
      if (!binding || !citedReferenceIds.has(reference.id)) continue;
      const verified = this.manuscripts.readBibliographyBinding(binding);
      if (kernelHash(verified.projection) !== kernelHash(reference.bibliographyProjection)) agentFail("relation_mismatch");
      const key = `${binding.artifactId}:${binding.revisionId}`;
      const group = bibliographyGroups.get(key) ?? { artifactId: binding.artifactId, revisionId: binding.revisionId, entries: [] };
      if (!group.entries.some(entry => entry.id === verified.entry.id)) group.entries.push(verified.entry);
      bibliographyGroups.set(key, group);
    }
    const choices: ManuscriptHandoffChoice[] = [];
    for (const runId of new Set([...refs.values()].map(ref => ref.runId))) {
      const runRefs = [...refs.values()].filter(ref => ref.runId === runId);
      for (const c of this.runs.repository.records(runId, "candidate")) {
        const name = String(c.payload.name);
        if (c.actorKind !== "runtime" || c.payload.status !== "indexed" ||
          !runRefs.some(ref => c.goalRevision === ref.goalRevision && c.grantRevision === ref.grantRevision) ||
          !/\.(?:py|ipynb|json|md|txt)$/i.test(name) || /^(?:input\.|chat|conversation|session|credential)/i.test(name)) continue;
        const selection: ManuscriptHandoffAttachment = { kind: "run_candidate", runId, candidateId: c.id };
        choices.push({ key: kernelHash(selection), selection, name, digest: String(c.payload.digest), bytes: Number(c.payload.bytes),
          relation: name === "reproduction.json"
            ? "所选真实运行的原复现包；明确选择后包含其中的输入快照、代码与结果 / Original reproduction package, including its input snapshot, code and outputs."
            : "所选真实运行的既有候选附件；单个附件自身不证明已执行 / Existing candidate from the selected actual run; execution is established by the indexed job, not the attachment alone." });
      }
    }
    // Only directly referenced source versions can be offered; none is selected by default.
    const materialVersions = new Map<string, { artifactId: string; revisionId: string }>();
    for (const ref of sources.values()) materialVersions.set(`${ref.artifactId}:${ref.revisionId}`, ref);
    for (const ref of [document.selection.literature, document.selection.results])
      if (ref) materialVersions.set(`${ref.artifactId}:${ref.revisionId}`, ref);
    for (const ref of document.selection.revisionEvidence)
      materialVersions.set(`${ref.artifactId}:${ref.revisionId}`, ref);
    for (const ref of materialVersions.values()) {
      const source = this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId }), selection: ManuscriptHandoffAttachment = { kind: "material", artifactId: ref.artifactId, revisionId: ref.revisionId };
      if (!/\.(?:py|ipynb|json|md|txt|csv|jsonl)$/i.test(source.material.name)) continue;
      choices.push({ key: kernelHash(selection), selection, name: source.material.name, digest: source.material.original.digest,
        bytes: source.material.original.bytes, relation: "直接依据的确切版本；关联不代表复制授权，需明确选择 / Exact directly referenced version; copy only after explicit selection." });
    }
    const bibliographyAttachmentTexts = new Map<string, string>();
    for (const group of bibliographyGroups.values()) for (const format of ["bibtex", "ris", "csl-json"] as const) {
      const selection: ManuscriptHandoffAttachment = { kind: "bibliography", artifactId: group.artifactId, revisionId: group.revisionId,
        entryIds: group.entries.map(entry => entry.id), format }, text = exportBibliography(format, group.entries), key = kernelHash(selection),
        digest = kernelBytesHash(text), extension = format === "bibtex" ? "bib" : format === "csl-json" ? "json" : "ris",
        name = `本稿所引书目-${kernelHash({ artifactId: group.artifactId, revisionId: group.revisionId }).slice(0, 10)}.${extension}`,
        sourceFormats = [...new Set(group.entries.map(entry => entry.format))].sort(),
        convertedFormats = sourceFormats.filter(sourceFormat => sourceFormat !== format),
        sameFormatCount = group.entries.filter(entry => entry.format === format).length,
        conversion = convertedFormats.length
          ? `跨格式转换 / Converted: ${convertedFormats.map(sourceFormat => `${bibliographyFormatLabel(sourceFormat)} -> ${bibliographyFormatLabel(format)}`).join(", ")}.`
          : `无跨格式转换 / No cross-format conversion: ${bibliographyFormatLabel(format)} entries retain their original format.`,
        retention = sameFormatCount === group.entries.length
          ? `所有条目均保留原始条目文本及上下文 / All entries retain their original entry text and context.`
          : sameFormatCount > 0
            ? `${sameFormatCount} 条目标格式记录保留原始条目文本及上下文 / ${sameFormatCount} entries already in the target format retain their original entry text and context.`
            : `源条目均转换为目标格式 / All source entries are converted to the target format.`,
        relation = `${group.entries.length} 条本稿实际引用的记录，来自确切已采纳版本 ${group.artifactId}@${group.revisionId}；仅显式选择时附带。源格式 / Source formats: ${sourceFormats.map(bibliographyFormatLabel).join(", ")}；目标格式 / Target format: ${bibliographyFormatLabel(format)}. ${conversion} ${retention} 跨格式转换仅保留通用书目字段；个人姓名与团体作者的结构区分、详细日期及扩展字段可能丢失。原始字段仍保留在交接来源索引中；所引条目子集不表示书目库级冲突已解决。 / Included only when explicitly selected. Cross-format conversion keeps common bibliographic fields only; structured personal/group author distinctions, detailed dates and extension fields may be lost. Raw fields remain in the handoff source index, and the cited subset does not establish that library-level conflicts are resolved.`;
      bibliographyAttachmentTexts.set(key, text);
      choices.push({ key, selection, name, digest, bytes: Buffer.byteLength(text),
        relation });
    }
    const attachments = selected.map(selection => {
      const choice = choices.find(c => c.key === kernelHash(selection)) ?? agentFail("permission_denied");
      let text: string;
      if (selection.kind === "run_candidate") text = this.runs.candidateText(selection.runId, selection.candidateId);
      else if (selection.kind === "bibliography") text = bibliographyAttachmentTexts.get(choice.key) ?? agentFail("source_changed");
      else {
        const original = this.materials.export({ artifactId: selection.artifactId, revisionId: selection.revisionId, part: "original" });
        text = new TextDecoder("utf-8", { fatal: true }).decode(original.bytes);
        if (kernelBytesHash(text) !== original.digest) agentFail("source_changed");
      }
      if (kernelBytesHash(text) !== choice.digest || Buffer.byteLength(text) !== choice.bytes) agentFail("source_changed");
      // IDs namespace each attachment, preserving names without collision or overwriting.
      const name = `附件/${choice.key.slice(0, 16)}/${choice.name}`;
      return { selection, relation: choice.relation, file: file(name, text) };
    });
    const figureFiles: ManuscriptHandoffFile[] = [], figureAssets: ManuscriptHandoffFigureAsset[] = [], figureIndex: Record<string, unknown>[] = [],
      figureBlocks = blocks.filter(block => block.kind === "figure" && block.figureRef),
      uniqueFigures = new Map(figureBlocks.flatMap(block => block.figureRef ? [[`${block.figureRef.artifactId}:${block.figureRef.revisionId}`, block.figureRef] as const] : []));
    for (const ref of uniqueFigures.values()) {
      const readFigure = this.manuscripts.figures.readAdopted(ref), figure = readFigure.document, figureAdoption = readFigure.adoption;
      if (!figureAdoption) agentFail("result_unproven");
      if (figure.projectId !== this.projectId || figureAdoption.artifactId !== ref.artifactId || figureAdoption.revisionId !== ref.revisionId)
        agentFail("result_unproven");
      const paths = manuscriptFigureAssetPaths(ref), svg = file(paths.svg, figure.assets.svg.text), png = binaryFile(paths.png, figure.assets.png.data, figure.assets.png.digest, figure.assets.png.bytes, "image/png"),
        spec = file(paths.spec, JSON.stringify(figure.spec, null, 2)), plotData = file(paths.plotData, JSON.stringify(figure.plotData, null, 2)), entries = [svg, png, spec, plotData],
        blockIds = figureBlocks.filter(block => block.figureRef?.artifactId === ref.artifactId && block.figureRef.revisionId === ref.revisionId).map(block => block.id),
        sourceProjection = figure.spec.source.projection, method = sourceProjection.method, preparation = "preparation" in method ? method.preparation : null;
      if (svg.digest !== figure.assets.svg.digest || svg.bytes !== figure.assets.svg.bytes) agentFail("source_changed");
      figureFiles.push(...entries);
      const listedFiles = entries.map(entry => ({ path: entry.name, mimeType: entry.mimeType ?? "application/octet-stream", encoding: entry.encoding ?? "utf8" as const, digest: entry.digest, bytes: entry.bytes }));
      figureAssets.push({ figureRef: ref, figureId: figure.figureId, title: figure.spec.title, blockIds, files: listedFiles });
      figureIndex.push({ figureRef: ref, figureId: figure.figureId, draftId: figure.draftId, adoption: figureAdoption,
        title: figure.spec.title, metric: figure.spec.metric, groups: figure.spec.groups, specDigest: kernelHash(figure.spec), plotDataDigest: figure.plotData.plotDataDigest,
        source: { sourceId: figure.spec.source.sourceId, ref: figure.spec.source.ref, projectionDigest: figure.spec.source.projectionDigest,
          method: { id: method.id, version: method.version, variables: method.variables, missing: method.missing, duplicates: method.duplicates, ...(method.id === "welch-two-sample" ? { comparison: method.comparison, independence: method.independence, algorithm: method.algorithm } : {}) },
          preparation: preparation ? { numericConversion: preparation.numericConversion, missingMarkers: preparation.missingMarkers, dictionary: preparation.dictionary } : null,
          preparationCommitment: sourceProjection.preparationCommitment ?? null },
        assets: { svg: { path: paths.svg, mediaType: figure.assets.svg.mediaType, digest: figure.assets.svg.digest, bytes: figure.assets.svg.bytes },
          png: { path: paths.png, mediaType: figure.assets.png.mediaType, digest: figure.assets.png.digest, bytes: figure.assets.png.bytes, width: figure.assets.png.width, height: figure.assets.png.height },
          spec: { path: paths.spec, digest: spec.digest, bytes: spec.bytes }, plotData: { path: paths.plotData, digest: plotData.digest, bytes: plotData.bytes } }, blockIds });
    }
    const issues = blocks.filter(block => block.basis === "missing").map(block => `待补内容 / Missing content: ${block.id}`);
    for (const source of sourceIndex) {
      if (source.newerRevisionId) issues.push(`历史来源版本 / Historical source: ${source.ref.artifactId}:${source.ref.revisionId}`);
      for (const gap of source.gaps) issues.push(`${source.ref.artifactId}: ${gap}`);
    }
    for (const projection of projections) if (projection.status !== "completed")
      issues.push(`部分执行结果 / Partial execution: ${projection.ref.runId}:${projection.ref.jobAttemptId}`);
    const excluded = ["未选中的原始文件 / Unselected originals", "其他项目 / Other projects", "聊天、凭证及隐藏推理 / Chats, credentials and hidden reasoning"];
    const notes = file("交接说明.md", `# 研究稿件交接说明\n\n稿件：${document.title}\n\n冻结版本：${adoption.artifactId} / ${adoption.revisionId}\n\n采纳回执：${adoption.receiptId}\n\n这是本地可编辑交接；不授予接收方新的研究权威。\n\n## 阅读与修改\n\n打开「研究稿件.md」；「来源与运行索引.json」记录稿件块、来源版本、定位、数值绑定与真实运行身份。Markdown 中的作者候选、缺证与待补仍保留原身份。引用关系为必需记录；原始文件仅按本次选择包含。\n\n## 图形及其冻结资产\n\n每幅图形按确切已采纳版本打包：SVG 和 PNG 图像、规格数据及绘图数据均有独立相对路径、字节数与摘要。「来源与运行索引.json」将图形版本与数据来源、方法、准备记录和稿件块关联起来。作者解释与程序核验的数据分开保存。\n\n${figureAssets.length ? figureAssets.flatMap(asset => [`- ${asset.title}：${asset.figureRef.artifactId}@${asset.figureRef.revisionId}`, ...asset.files.map(item => `  - ${item.path}（${item.mimeType}，${item.bytes} 字节，SHA-256 ${item.digest}）`)]).join("\n") : "本稿没有图形块。"}\n\n## 执行与复现边界\n\n包不能独立重跑：运行环境、依赖、授权与原始数据是否完整尚未确立。已有运行成功不证明研究解释成立；未选附件和未知条件不能当作已提供。若明确选择 reproduction.json，它保留原输入快照、代码和结果；其中未执行的 Notebook 仍未执行。\n\n## 所选附件\n\n${attachments.length ? attachments.map(a => `- ${a.file.name}：${a.relation}`).join("\n") : "无。"}\n\n## 缺失、未知与限制\n\n${issues.length ? issues.map(issue => `- ${issue}`).join("\n") : "本次确定性关系检查未发现缺失；科研解释、使用许可和独立可复现性仍未确立。"}\n\n## 未包含\n\n${excluded.map(item => `- ${item}`).join("\n")}\n`);
    const manuscriptFile = file("研究稿件.md", handoffMarkdown);
    const blockIndex = document.sections.flatMap((section, sectionOrder) => section.blocks.map((block, blockOrder) => {
      return { sectionId: section.id, sectionKind: section.kind, sectionOrder, blockId: block.id, blockOrder,
        locator: block.kind === "figure" ? null : `sestina:block:${section.id}:${block.id}`,
        manuscriptPosition: null,
        textDigest: kernelBytesHash(block.text), basis: block.basis, editKind: block.editKind ?? null, editOrigin: block.editOrigin ?? null,
        sourceRefs: block.sourceRefs, citations: block.citations, resultRefs: block.resultRefs, bindings: block.bindings, updateStatus: block.updateStatus,
        ...(block.authorEvidence ? { authorEvidence: block.authorEvidence } : {}),
        ...(block.resultsPresentation ? { resultsPresentation: block.resultsPresentation } : {}),
        ...(block.kind === "figure" ? { figureRef: block.figureRef, figureCaption: block.figureCaption, figureAltText: block.figureAltText, figureAuthorExplanation: block.figureAuthorExplanation } : {}),
        derivedFromBlocks: block.derivedFromBlocks ?? [], citationRemaps: block.citationRemaps ?? [], literatureMaterialRef: block.literatureMaterialRef ?? null, resultMaterialRef: block.resultMaterialRef ?? null, planRef: block.planRef ?? null, reproductionReportId: block.reproductionReportId ?? null };
    }));
    const bibliographyRecords: ManuscriptHandoffBibliographyRecord[] = document.references.map((reference, index) => ({
      referenceId: reference.id,
      citationNumber: index + 1,
      sourceRef: reference.sourceRef,
      sourceName: reference.sourceName,
      binding: reference.bibliographyBinding ?? null,
      projection: reference.bibliographyProjection ?? null,
      missingFields: [...reference.missingFields],
      identityStatus: reference.bibliographyBinding ? "researcher_confirmed" : "unbound",
      contentSupport: "not_established",
    }));
    // Copy the author's descriptions of used rows, never the rest of the matrix
    // or its unselected quotations. Each use remains independently locatable.
    const authorMatrices = new KernelAuthorMatrix(this.db, this.projectId);
    const matrices = new Map<string, ReturnType<KernelAuthorMatrix["matrix"]>>();
    const usedAuthorRows = new Map<string, {
      matrixRef: { artifactId: string; revisionId: string }; adoptionReceiptId: string; rowId: string; rowDigest: string;
      entryId: string; linkId: string; fields: unknown; fieldStates: unknown; note: string; interpretation: string; unverified: string[];
      uses: { sectionId: string; blockId: string; referenceId: string; excerptKey: string; quote: string;
        sourceRef: MaterialSourceRef; locator: ManuscriptCitation["locator"]; start: number; end: number;
        materialPart: string; providedScope: string; providedCoverage: string; gaps: string[]; relationReason: string; confirmationReason: string }[];
    }>();
    for (const section of document.sections) for (const block of section.blocks) for (const citation of block.citations) {
      const evidence = citation.authorEvidence;
      if (!evidence) continue;
      const matrixKey = kernelHash(evidence.matrixRef);
      let matrix = matrices.get(matrixKey);
      if (!matrix) { matrix = authorMatrices.matrix(evidence.matrixRef); matrices.set(matrixKey, matrix); }
      if (matrix.receiptId !== evidence.adoptionReceiptId) agentFail("authority_required");
      const row = matrix.doc.rows.find(item => item.id === evidence.rowId) ?? agentFail("relation_mismatch");
      if (kernelHash(row) !== evidence.rowDigest) agentFail("relation_mismatch");
      const selectedExcerpt = row.citations.find(item => kernelHash(item) === evidence.excerptKey) ?? agentFail("relation_mismatch");
      const citationSource = (value: typeof selectedExcerpt | typeof citation) => ({ sourceKey: value.sourceKey, start: value.start,
        end: value.end, quote: value.quote, sourceRef: value.sourceRef, locator: value.locator });
      if (selectedExcerpt.linkId !== evidence.linkId || kernelHash(citationSource(selectedExcerpt)) !== kernelHash(citationSource(citation))) agentFail("relation_mismatch");
      const key = kernelHash({ matrixRef: evidence.matrixRef, rowId: row.id });
      let used = usedAuthorRows.get(key);
      if (!used) {
        used = { matrixRef: evidence.matrixRef, adoptionReceiptId: evidence.adoptionReceiptId, rowId: row.id, rowDigest: evidence.rowDigest,
          entryId: row.entryId, linkId: row.linkId, fields: row.fields, fieldStates: row.fieldStates, note: row.note,
          interpretation: row.interpretation, unverified: [...row.unverified], uses: [] };
        usedAuthorRows.set(key, used);
      }
      used.uses.push({ sectionId: section.id, blockId: block.id, referenceId: manuscriptCitationReferenceId(citation), excerptKey: evidence.excerptKey,
        quote: citation.quote, sourceRef: citation.sourceRef, locator: citation.locator, start: citation.start, end: citation.end,
        materialPart: evidence.materialPart, providedScope: evidence.providedScope, providedCoverage: evidence.providedCoverage,
        gaps: [...evidence.gaps], relationReason: evidence.relationReason, confirmationReason: evidence.confirmationReason });
    }
    const index = file("来源与运行索引.json", JSON.stringify({ format: "sestina-manuscript-handoff", schemaVersion: "1.1.0",
      manuscript: { manuscriptId: v.manuscriptId, draftId: v.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId,
        receiptId: adoption.receiptId, reviewId: adoption.reviewId, digest: manuscriptFile.digest, path: manuscriptFile.name, language: document.language },
      reflow: reflowManifest,
      selection: document.selection, terminology: document.terminology, references: document.references,
      bibliographyRecords,
      ...(usedAuthorRows.size ? { authorEvidenceRows: [...usedAuthorRows.values()] } : {}),
      blocks: blockIndex, sources: sourceIndex, sourceStates: read.sourceStates, results: projections, executions: executionRecords,
      figures: figureIndex,
      derivedBlockSources: [...derivedBlocks.values()].map(({ draftId, sectionId, block, blockDigest }) => ({ draftId, sectionId, blockId: block.id, blockDigest,
        textDigest: kernelBytesHash(block.text), basis: block.basis, sourceRefs: block.sourceRefs, citations: block.citations, resultRefs: block.resultRefs,
        ...(block.authorEvidence ? { authorEvidence: block.authorEvidence } : {}),
        bindings: block.bindings, ...(block.resultsPresentation ? { resultsPresentation: block.resultsPresentation } : {}), derivedFromBlocks: block.derivedFromBlocks ?? [], citationRemaps: block.citationRemaps ?? [], literatureMaterialRef: block.literatureMaterialRef ?? null,
        resultMaterialRef: block.resultMaterialRef ?? null, planRef: block.planRef ?? null, reproductionReportId: block.reproductionReportId ?? null })),
      attachments: attachments.map(a => ({ ...a.selection, relation: a.relation, path: a.file.name, digest: a.file.digest, bytes: a.file.bytes })),
      files: [manuscriptFile, notes, ...attachments.map(a => a.file), ...figureFiles].map(f => ({ path: f.name, mimeType: f.mimeType ?? "application/octet-stream", encoding: f.encoding ?? "utf8", digest: f.digest, bytes: f.bytes })),
      issues, excluded, independentlyRerunnable: "not_established", authorityTransferred: false,
    }, null, 2));
    const files = [manuscriptFile, index, notes, ...attachments.map(a => a.file), ...figureFiles];
    let revisionDelivery: ManuscriptHandoffPreview["revisionDelivery"];
    if (v.revisionDelivery !== undefined) {
      const selection = kernelRecord(v.revisionDelivery, ["replies", "matrix", "reportIds"]);
      const delivery = new KernelOpinions(this.db, this.projectId).deliverySelection({ manuscriptId: v.manuscriptId, draftId: v.draftId,
        artifactId: v.artifactId, revisionId: v.revisionId, replies: selection.replies, matrix: selection.matrix, reportIds: selection.reportIds });
      const { replyText, matrixMarkdown, matrixJson, reportFiles, ...projection } = delivery;
      revisionDelivery = projection;
      const extras = [file("逐条回复.md", replyText), file("意见处置矩阵.md", matrixMarkdown), file("意见处置矩阵.json", matrixJson),
        ...reportFiles.map(output => file(output.name, output.text))];
      const revisionIndex = file("返修来源与版本索引.json", JSON.stringify({ format: "sestina-revision-delivery", schemaVersion: "1.0.0",
        manuscript: { manuscriptId: v.manuscriptId, draftId: v.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId, receiptId: adoption.receiptId },
        ...projection, files: extras.map(entry => ({ path: entry.name, bytes: entry.bytes, digest: entry.digest, mimeType: entry.mimeType })) }, null, 2));
      files.push(...extras, revisionIndex);
      issues.push(...projection.issues);
    }
    // The same path and content validation is applied during preview and final archive creation.
    createManuscriptArchive(files);
    const frozen = { manuscriptId: String(v.manuscriptId), draftId: String(v.draftId), artifactId: adoption.artifactId,
      revisionId: adoption.revisionId, files, figureAssets, issues, excluded, bibliographyRecords, canRerun: false as const,
      ...(revisionDelivery ? { revisionDelivery } : {}) };
    return { ...frozen, previewHash: kernelHash(frozen), choices };
  }
}
