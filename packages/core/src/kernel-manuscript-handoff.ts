import {
  agentFail, agentId, buildResultsBindings, kernelBytesHash, kernelHash, kernelRecord,
  manuscriptBlockDigest, type ManuscriptBlock, type MaterialSourceRef, type ResultsSourceRef,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelManuscripts } from "./kernel-manuscripts.js";
import { KernelMaterials } from "./kernel-materials.js";
import { KernelRuns } from "./kernel-runs.js";
import { resolveResultsSource } from "./kernel-results.js";
import { createManuscriptArchive, type ManuscriptHandoffFile } from "./manuscript-archive.js";

export type ManuscriptHandoffAttachment =
  | { kind: "run_candidate"; runId: string; candidateId: string }
  | { kind: "material"; artifactId: string; revisionId: string };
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
  choices: ManuscriptHandoffChoice[];
  issues: string[];
  excluded: string[];
  canRerun: false;
}
function attachment(input: unknown): ManuscriptHandoffAttachment {
  const v = kernelRecord(input, ["kind", "runId", "candidateId", "artifactId", "revisionId"]);
  if (v.kind === "run_candidate" && v.artifactId === undefined && v.revisionId === undefined) {
    agentId(v.runId); agentId(v.candidateId);
    return { kind: v.kind, runId: v.runId, candidateId: v.candidateId };
  }
  if (v.kind === "material" && v.runId === undefined && v.candidateId === undefined) {
    agentId(v.artifactId); agentId(v.revisionId);
    return { kind: v.kind, artifactId: v.artifactId, revisionId: v.revisionId };
  }
  return agentFail("invalid_record");
}
function file(name: string, text: string): ManuscriptHandoffFile {
  return { name, text, digest: kernelBytesHash(text), bytes: Buffer.byteLength(text) };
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
    const v = kernelRecord(input, ["manuscriptId", "draftId", "artifactId", "revisionId", "attachments"]);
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
    const document = read.manuscript, blocks = document.sections.flatMap(section => section.blocks);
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
    if (blocks.some(block => block.bindingStatus === "needs_calibration" || block.updateStatus === "needs_calibration")) agentFail("result_unproven");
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
    const attachments = selected.map(selection => {
      const choice = choices.find(c => c.key === kernelHash(selection)) ?? agentFail("permission_denied");
      let text: string;
      if (selection.kind === "run_candidate") text = this.runs.candidateText(selection.runId, selection.candidateId);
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
    const issues = blocks.filter(block => block.basis === "missing").map(block => `待补内容 / Missing content: ${block.id}`);
    for (const source of sourceIndex) {
      if (source.newerRevisionId) issues.push(`历史来源版本 / Historical source: ${source.ref.artifactId}:${source.ref.revisionId}`);
      for (const gap of source.gaps) issues.push(`${source.ref.artifactId}: ${gap}`);
    }
    for (const projection of projections) if (projection.status !== "completed")
      issues.push(`部分执行结果 / Partial execution: ${projection.ref.runId}:${projection.ref.jobAttemptId}`);
    const excluded = ["未选中的原始文件 / Unselected originals", "其他项目 / Other projects", "聊天、凭证及隐藏推理 / Chats, credentials and hidden reasoning"];
    const notes = file("交接说明.md", `# 研究稿件交接说明\n\n稿件：${document.title}\n\n冻结版本：${adoption.artifactId} / ${adoption.revisionId}\n\n采纳回执：${adoption.receiptId}\n\n这是本地可编辑交接；不授予接收方新的研究权威。\n\n## 阅读与修改\n\n打开「研究稿件.md」；「来源与运行索引.json」记录稿件块、来源版本、定位、数值绑定与真实运行身份。Markdown 中的作者候选、缺证与待补仍保留原身份。引用关系为必需记录；原始文件仅按本次选择包含。\n\n## 执行与复现边界\n\n包不能独立重跑：运行环境、依赖、授权与原始数据是否完整尚未确立。已有运行成功不证明研究解释成立；未选附件和未知条件不能当作已提供。若明确选择 reproduction.json，它保留原输入快照、代码和结果；其中未执行的 Notebook 仍未执行。\n\n## 所选附件\n\n${attachments.length ? attachments.map(a => `- ${a.file.name}：${a.relation}`).join("\n") : "无。"}\n\n## 缺失、未知与限制\n\n${issues.length ? issues.map(issue => `- ${issue}`).join("\n") : "本次确定性关系检查未发现缺失；科研解释、使用许可和独立可复现性仍未确立。"}\n\n## 未包含\n\n${excluded.map(item => `- ${item}`).join("\n")}\n`);
    const manuscriptFile = file("研究稿件.md", read.markdown);
    let cursor = 0;
    const blockIndex = document.sections.flatMap((section, sectionOrder) => section.blocks.map((block, blockOrder) => {
      const start = read.markdown.indexOf(block.text, cursor);
      if (start >= 0) cursor = start + block.text.length;
      return { sectionId: section.id, sectionKind: section.kind, sectionOrder, blockId: block.id, blockOrder,
        manuscriptPosition: start >= 0 ? { start, end: start + block.text.length, convention: "utf-16-code-units-end-exclusive" } : null,
        textDigest: kernelBytesHash(block.text), basis: block.basis, editKind: block.editKind ?? null, editOrigin: block.editOrigin ?? null,
        sourceRefs: block.sourceRefs, citations: block.citations, resultRefs: block.resultRefs, bindings: block.bindings, updateStatus: block.updateStatus,
        derivedFromBlocks: block.derivedFromBlocks ?? [], citationRemaps: block.citationRemaps ?? [], literatureMaterialRef: block.literatureMaterialRef ?? null, resultMaterialRef: block.resultMaterialRef ?? null, planRef: block.planRef ?? null, reproductionReportId: block.reproductionReportId ?? null };
    }));
    const index = file("来源与运行索引.json", JSON.stringify({ format: "sestina-manuscript-handoff", schemaVersion: "1.0.0",
      manuscript: { manuscriptId: v.manuscriptId, draftId: v.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId,
        receiptId: adoption.receiptId, reviewId: adoption.reviewId, digest: manuscriptFile.digest, path: manuscriptFile.name, language: document.language },
      selection: document.selection, terminology: document.terminology, references: document.references,
      blocks: blockIndex, sources: sourceIndex, sourceStates: read.sourceStates, results: projections, executions: executionRecords,
      derivedBlockSources: [...derivedBlocks.values()].map(({ draftId, sectionId, block, blockDigest }) => ({ draftId, sectionId, blockId: block.id, blockDigest,
        textDigest: kernelBytesHash(block.text), basis: block.basis, sourceRefs: block.sourceRefs, citations: block.citations, resultRefs: block.resultRefs,
        bindings: block.bindings, derivedFromBlocks: block.derivedFromBlocks ?? [], citationRemaps: block.citationRemaps ?? [], literatureMaterialRef: block.literatureMaterialRef ?? null,
        resultMaterialRef: block.resultMaterialRef ?? null, planRef: block.planRef ?? null, reproductionReportId: block.reproductionReportId ?? null })),
      attachments: attachments.map(a => ({ ...a.selection, relation: a.relation, path: a.file.name, digest: a.file.digest, bytes: a.file.bytes })),
      files: [manuscriptFile, notes, ...attachments.map(a => a.file)].map(f => ({ path: f.name, digest: f.digest, bytes: f.bytes })),
      issues, excluded, independentlyRerunnable: "not_established", authorityTransferred: false,
    }, null, 2));
    const files = [manuscriptFile, index, notes, ...attachments.map(a => a.file)];
    // The same path and content validation is applied during preview and final archive creation.
    createManuscriptArchive(files);
    const frozen = { manuscriptId: String(v.manuscriptId), draftId: String(v.draftId), artifactId: adoption.artifactId,
      revisionId: adoption.revisionId, files, issues, excluded, canRerun: false as const };
    return { ...frozen, previewHash: kernelHash(frozen), choices };
  }
}
