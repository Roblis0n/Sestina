import { correctionDelivery } from "./kernel-correction-delivery.js";
import { createHash } from "node:crypto";
import {
  agentFail, agentId, buildResultsBindings, exportBibliography, figureResultsSources, kernelBytesHash, kernelHash, kernelRecord, manuscriptCitationReferenceId, manuscriptFigureAssetPaths, manuscriptReferenceId, renderManuscriptMarkdown,
  manuscriptBlockDigest, manuscriptObjectNumbering, manuscriptObjectReferenceLabel, manuscriptObjectReferencePattern,
  type ManuscriptObjectKind, type BibliographyBinding, type BibliographyEntry, type BibliographyFormat, type BibliographyManuscriptProjection,
  type ManuscriptBlock, type ManuscriptCitation, type MaterialSourceRef, type ResultsSourceRef,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelManuscripts, type ManuscriptAuthorStatement } from "./kernel-manuscripts.js";
import { KernelAuthorMatrix } from "./kernel-author-matrix.js";
import { KernelMaterials, withMaterialVerificationScope } from "./kernel-materials.js";
import { KernelRuns } from "./kernel-runs.js";
import { KernelOpinions } from "./kernel-opinions.js";
import { KernelOpinionDocx } from "./kernel-opinion-docx.js";
import { resolveResultsSource } from "./kernel-results.js";
import { createManuscriptArchive, type ManuscriptHandoffFile } from "./manuscript-archive.js";
import { createManuscriptMarkdownReflowManifest, renderManuscriptHandoffMarkdown } from "./manuscript-external-format.js";
import { indexWordFollowUpReply, selectWordReplyDelivery, type WordReplyDeliveryResult } from "./kernel-word-reply-selection.js";
import { previewWordThreadTransfer, wordThreadTransferAuthor, type WordThreadTransferPreview } from "./kernel-word-thread-transfer.js";
import { addWordCommentReplies, inspectWordCommentConversations, transferWordCommentThreads } from "./word-comment-threads.js";
import { analysisTableJoinObservationDetails, analysisTableJoinOverallObservationDetails } from "./kernel-analysis-table-join-comparison.js";
import { manuscriptFigureObservationDetails } from "./kernel-manuscript-figure-observations.js";
import { revisionOptions, trackedOptions, type RevisionDeliveryDocument } from "./kernel-revision-selection.js";
import { renderLegacyRevisionMarkdown, renderRevisionMarkdown, responseObservation, revisionResponseParagraphs, type RevisionResponseDocument } from "./kernel-revision-documents.js";
import { prepareRevisionWord } from "./kernel-revision-word.js";
import { frozenUnits, unitCaption } from "./kernel-opinion-units.js";
import { finishTrackedDelivery, planTrackedDelivery } from "./kernel-tracked-delivery.js";

export type WordReplyPreview = Pick<WordReplyDeliveryResult, "source" | "items"> & { author: string };
export type RevisionDeliveryProjection = Omit<ReturnType<KernelOpinions["deliverySelection"]>,
  "replyText" | "matrixMarkdown" | "matrixJson" | "reportFiles" | "wordReplySelection" | "frozenScope">;
type DeliveryPreviewScope = RevisionDeliveryProjection & { authorStatements?: ManuscriptAuthorStatement[];
  unitsObservations?: { responseId: string; bindingId: string; itemId: string; associationId: string; path: string; digest: string };
  groupObservations?: GroupObservationPreview; figureGroupObservations?: FigureGroupObservationPreview; overallObservations?: OverallObservationPreview };
type DeliveryPreviewEntry = DeliveryPreviewScope & ReturnType<KernelOpinions["deliverySelection"]>["frozenScope"] & {
  replyText: string; files: ReturnType<typeof fileIndex>[] };
const revisionIndexName = "返修来源与版本索引.json";
const wordReplyFilename = "带批注答复的研究稿件.docx";
export const manuscriptWordThreadFilename = "所选稿件（含原批注）.docx";
const docxMimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
type GroupObservationDetails = ReturnType<typeof analysisTableJoinObservationDetails>;
type OverallObservationDetails = ReturnType<typeof analysisTableJoinOverallObservationDetails>;
type GroupObservationPreview = GroupObservationDetails & {
  path: string; digest: string; itemId: string; responseId: string;
};
type FigureGroupObservationPreview = GroupObservationDetails & {
  path: string; digest: string; source: ReturnType<typeof manuscriptFigureObservationDetails>["source"];
};
type OverallObservationPreview = OverallObservationDetails & {
  path: string; digest: string; itemId: string; responseId: string; bindingId: string; associationId: string;
  binding: NonNullable<RevisionDeliveryProjection["authorClaimBindings"]>[number]["binding"];
  statistics: { old: ReturnType<typeof fileIndex>; next: ReturnType<typeof fileIndex> };
  beforeSummary: { effectiveRows: number; sum: number; mean: number | null };
  afterSummary: { effectiveRows: number; sum: number; mean: number | null };
};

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
  revisionDelivery?: DeliveryPreviewScope & { wordReplies?: WordReplyPreview; wordThreadTransfer?: WordThreadTransferPreview; wordReplyRevisionId?: string;
    entries?: DeliveryPreviewEntry[]; document?: RevisionDeliveryDocument;
    responseDocument?: RevisionResponseDocument & { paragraphs: ReturnType<typeof revisionResponseParagraphs> } };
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
export function parseHandoffAttachment(input: unknown): ManuscriptHandoffAttachment {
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
    lower.endsWith(".md") ? "text/markdown" : lower.endsWith(".svg") ? "image/svg+xml" : lower.endsWith(".csv") ? "text/csv" : "text/plain";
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
function fileIndex(entry: ManuscriptHandoffFile) {
  return { path: entry.name, bytes: entry.bytes, digest: entry.digest, mimeType: entry.mimeType };
}

function csvCell(value: string | number): string {
  let text = String(value);
  if (typeof value === "string" && (text.startsWith("'") || /^[\s\p{Cc}]*[=+\-@\t\r]/u.test(text))) text = `'${text}`;
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function groupObservationFile(details: GroupObservationDetails | OverallObservationDetails, purpose: string) {
  const groupName = details.group.kind === "overall" ? "总体" : details.group.kind === "missing" ? "缺失分组" : details.group.group === "缺失分组" ? "缺失分组（实际组名）" :
    details.group.group.endsWith("组") ? details.group.group : `${details.group.group}组`;
  const oldVersion = `第${details.old.reference.version}版`, newVersion = `第${details.next.reference.version}版`;
  const oldLabel = oldVersion === newVersion ? `${oldVersion}前侧` : oldVersion;
  const newLabel = oldVersion === newVersion ? `${newVersion}后侧` : newVersion;
  const safeGroupName = Array.from(groupName.replace(/[\\/<>:"|?*]/gu, "_"), char => char.charCodeAt(0) < 32 ? "_" : char).join("");
  const namePart = Array.from(safeGroupName.replace(/[. ]+$/u, "")).slice(0, 100).join("") || "所选组";
  const reason = { included: "计入", other_group: "属于其他组", unmatched_reference: "未匹配对照记录", missing_value: "数值缺失", duplicate: "重复记录" } as const;
  const header = ["观测表数据记录号", "对照键", ...[oldLabel, newLabel].flatMap(label =>
    [`${label}实际分组`, `${label}观测值`, `${label}计入${groupName}均值`, `${label}纳入说明`]),
    `${oldLabel}分组状态`, `${newLabel}分组状态`];
  const rows = details.rows.map(row => [row.observationRecord, row.key, ...[row.before, row.after].flatMap(side =>
    [side.group ?? "缺失分组", side.value ?? "", side.counted ? "是" : "否", reason[side.reason]]),
    ...[row.before, row.after].map(side => details.group.kind === "overall" && side.referenceRecord === null
      ? "未匹配对照记录" : side.group === null ? "缺失" : "实际组名")]);
  return file(`${purpose}-${namePart}${oldLabel}与${newLabel}观测明细.csv`, "\uFEFF" + [header, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n");
}

const groupObservationReadingGuide = {
  encoding: "UTF-8 BOM",
  recordNumber: "观测表数据记录号从第一条数据开始，不含表头。",
  observedValue: "观测值为空表示数值缺失；有数值时是否进入所选组均值，请看对应的计入列。",
  groupStatus: "分组状态为缺失表示缺失分组，为实际组名表示实际分组字段的文字。",
  spreadsheetTextEscaping: "原始文本以单引号开头，或在前导空白及控制字符后以等号、加号、减号、@、制表符或回车开头时，CSV 会在该文本前增加一个单引号。读取原始文本时去掉增加的单引号。",
};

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
    return withMaterialVerificationScope(this.db, this.projectId, () => this.previewInVerificationScope(input).preview);
  }
  /** Only for checking archived 2.0.0 files predating the discussion option. */
  previewLegacyResponse(input: unknown): ManuscriptHandoffPreview {
    return withMaterialVerificationScope(this.db, this.projectId, () => this.previewInVerificationScope(input, true).preview);
  }
  prepare(input: unknown, expectedPreviewHash: unknown, ordinaryDocx?: Uint8Array): ManuscriptHandoffPreview {
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const { preview, completeWordReplyExport, trackedPlan } = this.previewInVerificationScope(input);
      if ((preview.revisionDelivery || trackedPlan || expectedPreviewHash !== undefined) && preview.previewHash !== expectedPreviewHash)
        agentFail("source_changed");
      if ((preview.revisionDelivery?.wordReplies || preview.revisionDelivery?.wordThreadTransfer) &&
          !completeWordReplyExport) agentFail("word_reply_delivery_unavailable");
      const files = completeWordReplyExport ? completeWordReplyExport(ordinaryDocx) : preview.files;
      if (!trackedPlan) return { ...preview, files };
      if (!ordinaryDocx) agentFail("revision_delivery_documents_required");
      const completed = finishTrackedDelivery(trackedPlan, files, ordinaryDocx, !!preview.revisionDelivery?.wordThreadTransfer);
      return { ...preview, files: completed.files, issues: [...preview.issues, ...completed.issues] };
    });
  }
  private previewInVerificationScope(input: unknown, legacyResponse = false) {
    const v = kernelRecord(input, ["manuscriptId", "draftId", "artifactId", "revisionId", "attachments", "revisionDelivery", "tracked"]);
    for (const key of ["manuscriptId", "draftId", "artifactId", "revisionId"]) agentId(v[key]);
    if (!Array.isArray(v.attachments) || v.attachments.length > 128) agentFail("invalid_record");
    const selected = v.attachments.map(parseHandoffAttachment);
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
    const objectNumbers = manuscriptObjectNumbering(document);
    const readableWording = (text: string) => text.replace(manuscriptObjectReferencePattern(), (_token, kind: ManuscriptObjectKind, blockId: string) =>
      manuscriptObjectReferenceLabel(objectNumbers, { kind, blockId }, document.language));
    const authorStatements = read.authorStatements.filter(statement => statement.historicalReview ?? statement.wordingChange).map(statement => {
      const { source, review, manuscriptReview, judgmentStatus, ...facts } = statement;
      void source; void review; void manuscriptReview;
      return { ...facts, status: judgmentStatus ?? facts.status, ...(judgmentStatus ? { storedStatus: facts.status } : {}),
        ...(statement.wordingChange ? { wordingChange: { before: readableWording(statement.wordingChange.before), after: readableWording(statement.wordingChange.after) } } : {}) };
    });
    if (canonicalMarkdown !== read.markdown) agentFail("result_unproven");
    const handoffMarkdown = renderManuscriptHandoffMarkdown(document, exportProjection, true);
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
        figureSources = figureResultsSources(figure.spec).map(({ role, sourceId, ref: sourceRef, projectionDigest, projection }) => {
          const method = projection.method, preparation = "preparation" in method ? method.preparation : null;
          return { role, sourceId, ref: sourceRef, projectionDigest,
            method: { id: method.id, version: method.version, variables: method.variables, missing: method.missing, duplicates: method.duplicates,
              ...(method.id === "welch-two-sample" ? { comparison: method.comparison, independence: method.independence, algorithm: method.algorithm } : {}) },
            preparation: preparation ? { numericConversion: preparation.numericConversion, missingMarkers: preparation.missingMarkers, dictionary: preparation.dictionary } : null,
            preparationCommitment: projection.preparationCommitment ?? null };
        });
      if (svg.digest !== figure.assets.svg.digest || svg.bytes !== figure.assets.svg.bytes) agentFail("source_changed");
      figureFiles.push(...entries);
      const listedFiles = entries.map(entry => ({ path: entry.name, mimeType: entry.mimeType ?? "application/octet-stream", encoding: entry.encoding ?? "utf8" as const, digest: entry.digest, bytes: entry.bytes }));
      figureAssets.push({ figureRef: ref, figureId: figure.figureId, title: figure.spec.title, blockIds, files: listedFiles });
      figureIndex.push({ figureRef: ref, figureId: figure.figureId, draftId: figure.draftId, adoption: figureAdoption,
        title: figure.spec.title, metric: figure.plotData.metric, groups: figure.spec.groups, specDigest: kernelHash(figure.spec), plotDataDigest: figure.plotData.plotDataDigest,
        ...(figure.spec.kind === "group-mean-comparison" ? { sources: figureSources } : { source: (() => {
          const { role, ...source } = figureSources[0] ?? agentFail("result_unproven");
          void role;
          return source;
        })() }),
        assets: { svg: { path: paths.svg, mediaType: figure.assets.svg.mediaType, digest: figure.assets.svg.digest, bytes: figure.assets.svg.bytes },
          png: { path: paths.png, mediaType: figure.assets.png.mediaType, digest: figure.assets.png.digest, bytes: figure.assets.png.bytes, width: figure.assets.png.width, height: figure.assets.png.height },
          spec: { path: paths.spec, digest: spec.digest, bytes: spec.bytes }, plotData: { path: paths.plotData, digest: plotData.digest, bytes: plotData.bytes } }, blockIds });
    }
    const statementNotes = authorStatements.flatMap(statement => {
      const lines: string[] = [];
      if (statement.wordingChange) lines.push("## 本次修改的稿件措辞", "", `原句「${statement.wordingChange.before}」`, "",
        `现句「${statement.wordingChange.after}」`, "", "现句待作者判断。", "");
      const history = statement.historicalReview;
      if (history?.status === "matched") {
        const rawGroup = history.review.decision.kind === "comparison" ? history.review.decision.group.group : null;
        const group = rawGroup ? rawGroup.endsWith("组") ? rawGroup : `${rawGroup}组` : "缺失分组";
        lines.push("## 仍有原复核依据的段落", "", history.text, "",
          `原复核选中${group}，保存于 Results v${statement.resultMaterialRef.version ?? "?"}（${statement.resultMaterialRef.revisionId}），针对 Results v${history.review.target.version ?? "?"}（${history.review.target.revisionId}）。`,
          "", `原复核理由为「${history.review.reason}」`, "",
          ...statement.outputs.map(output => `- ${output.role === "old" ? "旧版输出" : "新版输出"}来自 Run ${output.ref.runId}，文件为 ${output.ref.output.name}，SHA-256 为 ${output.ref.output.digest}。`),
          "", "此理由对应上述原段。稿件现句仍由作者判断。", "");
      } else if (history?.status === "unmatched") lines.push("## 原复核对应状态", "", "原段或引用输出无法对应，无法把历史理由归于当前稿件。", "");
      return lines;
    }).join("\n");
    const issues = blocks.filter(block => block.basis === "missing").map(block => `待补内容 / Missing content: ${block.id}`);
    for (const source of sourceIndex) {
      if (source.newerRevisionId) issues.push(`历史来源版本 / Historical source: ${source.ref.artifactId}:${source.ref.revisionId}`);
      for (const gap of source.gaps) issues.push(`${source.ref.artifactId}: ${gap}`);
    }
    for (const projection of projections) if (projection.status !== "completed")
      issues.push(`部分执行结果 / Partial execution: ${projection.ref.runId}:${projection.ref.jobAttemptId}`);
    const excluded = ["未选中的原始文件 / Unselected originals", "其他项目 / Other projects", "聊天、凭证及隐藏推理 / Chats, credentials and hidden reasoning"];
    const notes = file("交接说明.md", `# 研究稿件交接说明\n\n${statementNotes}稿件：${document.title}\n\n冻结版本：${adoption.artifactId} / ${adoption.revisionId}\n\n采纳回执：${adoption.receiptId}\n\n这是本地可编辑交接；不授予接收方新的研究权威。\n\n## 阅读与修改\n\n打开「研究稿件.md」；「来源与运行索引.json」记录稿件块、来源版本、定位、数值绑定与真实运行身份。Markdown 中的作者候选、缺证与待补仍保留原身份。引用关系为必需记录；原始文件仅按本次选择包含。\n\n## 图形及其冻结资产\n\n每幅图形按确切已采纳版本打包：SVG 和 PNG 图像、规格数据及绘图数据均有独立相对路径、字节数与摘要。「来源与运行索引.json」将图形版本与数据来源、方法、准备记录和稿件块关联起来。作者解释与程序核验的数据分开保存。\n\n${figureAssets.length ? figureAssets.flatMap(asset => [`- ${asset.title}：${asset.figureRef.artifactId}@${asset.figureRef.revisionId}`, ...asset.files.map(item => `  - ${item.path}（${item.mimeType}，${item.bytes} 字节，SHA-256 ${item.digest}）`)]).join("\n") : "本稿没有图形块。"}\n\n## 执行与复现边界\n\n包不能独立重跑：运行环境、依赖、授权与原始数据是否完整尚未确立。已有运行成功不证明研究解释成立；未选附件和未知条件不能当作已提供。若明确选择 reproduction.json，它保留原输入快照、代码和结果；其中未执行的 Notebook 仍未执行。\n\n## 所选附件\n\n${attachments.length ? attachments.map(a => `- ${a.file.name}：${a.relation}`).join("\n") : "无。"}\n\n## 缺失、未知与限制\n\n${issues.length ? issues.map(issue => `- ${issue}`).join("\n") : "本次确定性关系检查未发现缺失；科研解释、使用许可和独立可复现性仍未确立。"}\n\n## 未包含\n\n${excluded.map(item => `- ${item}`).join("\n")}\n`);
    const manuscriptFile = file("研究稿件.md", handoffMarkdown);
    const blockIndex = document.sections.flatMap((section, sectionOrder) => section.blocks.map((block, blockOrder) => {
      const exportedSection = exportProjection.sections[sectionOrder], exportedBlock = exportedSection?.blocks[blockOrder];
      if (exportedSection?.sectionId !== section.id || exportedBlock?.blockId !== block.id) agentFail("manuscript_binding_changed");
      if (block.statementReview && kernelHash(exportedBlock.authorStatement?.manuscriptReview ?? null) !== kernelHash(block.statementReview))
        agentFail("manuscript_binding_changed");
      const currentStatement = read.authorStatements.find(statement => statement.blockId === block.id);
      const { review: previousReview, ...separateStatement } = exportedBlock.authorStatement ?? {};
      void previousReview;
      return { sectionId: section.id, sectionKind: section.kind, sectionOrder, blockId: block.id, blockOrder,
        locator: block.kind === "figure" ? null : `sestina:block:${section.id}:${block.id}`,
        manuscriptPosition: null,
        textDigest: kernelBytesHash(block.text), basis: block.basis, editKind: block.editKind ?? null, editOrigin: block.editOrigin ?? null,
        sourceRefs: block.sourceRefs, citations: block.citations, resultRefs: block.resultRefs, bindings: block.bindings,
        updateStatus: currentStatement?.judgmentStatus ?? block.updateStatus,
        ...(currentStatement?.judgmentStatus ? { storedUpdateStatus: block.updateStatus } : {}),
        ...(block.authorEvidence ? { authorEvidence: block.authorEvidence } : {}),
        ...(exportedBlock.authorStatement ? { authorStatement: currentStatement?.historicalReview ? separateStatement : exportedBlock.authorStatement } : {}),
        ...(currentStatement?.historicalReview ? { historicalResultsReview: currentStatement.historicalReview } : {}),
        ...(currentStatement?.wordingChange ? { wordingChange: { before: readableWording(currentStatement.wordingChange.before), after: readableWording(currentStatement.wordingChange.after) } } : {}),
        ...(block.sourceBlockId ? { sourceBlockId: block.sourceBlockId } : {}),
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
    let completeWordReplyExport: ((ordinaryDocx?: Uint8Array) => ManuscriptHandoffFile[]) | undefined;
    let trackedPlan: ReturnType<typeof planTrackedDelivery> | undefined;
    if (v.tracked !== undefined) {
      const tracked = trackedOptions(v.tracked);
      if (v.revisionDelivery !== undefined || tracked.includeChanges || tracked.includeEvidence) agentFail("invalid_record");
      trackedPlan = planTrackedDelivery(this.manuscripts, exportProjection, { tracked, entries: [] });
    }
    const claimed = new Set<string>();
    const attachmentRegistry = new Map(attachments.map(a => [a.file.digest, a.file]));
    const prepareScope = (selection: Record<string, unknown>, ordinal?: number) => {
      const delivery = new KernelOpinions(this.db, this.projectId).deliverySelection({ manuscriptId: v.manuscriptId, draftId: v.draftId,
        artifactId: v.artifactId, revisionId: v.revisionId, replies: selection.replies, matrix: selection.matrix, reportIds: selection.reportIds }, legacyResponse);
      const { replyText, matrixMarkdown, matrixJson, reportFiles, wordReplySelection, frozenScope, ...baseProjection } = delivery;
      for (const itemId of delivery.itemIds) {
        const key = JSON.stringify([delivery.roundCandidateId, itemId]);
        if (claimed.has(key)) agentFail("revision_delivery_duplicate_item");
        claimed.add(key);
      }
      const projection = { ...baseProjection, ...(authorStatements.length ? { authorStatements } : {}) };
      let scope: DeliveryPreviewScope = projection;
      const prefix = ordinal === undefined ? "" : `正式答复/${String(ordinal).padStart(3, "0")}/`;
      const extras = [file(prefix + "逐条回复.md", replyText), file(prefix + "意见处置矩阵.md", matrixMarkdown), file(prefix + "意见处置矩阵.json", matrixJson)];
      const linked = [...extras];
      const include = (output: ManuscriptHandoffFile, manuscriptLevel = false) => {
        const prior = ordinal === undefined ? undefined : attachmentRegistry.get(output.digest);
        const saved = prior ?? { ...output, name: manuscriptLevel ? output.name : prefix + output.name };
        if (!prior) { extras.push(saved); attachmentRegistry.set(saved.digest, saved); }
        if ((!manuscriptLevel || ordinal === undefined) && !linked.some(entry => entry.name === saved.name)) linked.push(saved);
        return saved;
      };
      for (const output of reportFiles) include(file(output.name, output.text));
      let groupObservations: GroupObservationPreview | undefined;
      let groupObservationIndex: Record<string, unknown> | undefined;
      if (selection.groupObservations !== undefined) {
        const selected = kernelRecord(selection.groupObservations, ["itemId", "responseId", "resultRef", "newSourceRef", "group"]);
        agentId(selected.itemId);
        if (selected.responseId !== undefined) agentId(selected.responseId);
        const item = wordReplySelection.items.find(entry => entry.itemId === selected.itemId) ?? agentFail("relation_mismatch");
        const responses = item.responses ?? (item.response ? [item.response] : []);
        const response = selected.responseId === undefined
          ? responses.length === 1 ? responses[0] : undefined
          : responses.find(entry => entry.id === selected.responseId);
        if (!response || !item.comment) agentFail("relation_mismatch");
        const details = analysisTableJoinObservationDetails(this.materials,
          { resultRef: selected.resultRef, newSourceRef: selected.newSourceRef, group: selected.group });
        if (ordinal !== undefined) {
          const related = new Set([...refs.keys(), ...frozenScope.items.flatMap(row => row.resultRefs.map(kernelHash))]);
          for (const { fact } of projection.authorAssociations ?? []) {
            if ("oldSourceRef" in fact && "newSourceRef" in fact) {
              related.add(kernelHash(fact.oldSourceRef)); related.add(kernelHash(fact.newSourceRef));
            }
          }
          if (![selected.resultRef, selected.newSourceRef].every(ref => related.has(kernelHash(ref)))) agentFail("relation_mismatch");
        }
        const csv = include(groupObservationFile(details, "正式答复"));
        groupObservations = { ...details, path: csv.name, digest: csv.digest, itemId: item.itemId, responseId: response.id };
        const followUp = item.comment.followUp;
        groupObservationIndex = { ...fileIndex(csv), itemId: item.itemId, commentId: item.comment.id,
          responseId: response.id, replyRevision: projection.replies, group: details.group,
          csvReadingGuide: groupObservationReadingGuide,
          ...(followUp ? { followUp: { returnCandidateId: followUp.returnCandidateId, returnedDigest: followUp.returnedDigest,
            paragraphId: followUp.followUpParagraphId, durableId: followUp.followUpDurableId } } : {}),
          old: details.old, next: details.next, beforeEffectiveRows: details.beforeEffectiveRows, afterEffectiveRows: details.afterEffectiveRows };
        scope = { ...projection, groupObservations };
      }
      let figureGroupObservationIndex: Record<string, unknown> | undefined;
      if (selection.figureGroupObservations !== undefined) {
        const selected = kernelRecord(selection.figureGroupObservations, ["blockId", "group"]);
        const { source, details } = manuscriptFigureObservationDetails(this.manuscripts, {
          manuscriptId: v.manuscriptId, draftId: v.draftId, artifactId: v.artifactId,
          revisionId: v.revisionId, blockId: selected.blockId, group: selected.group,
        });
        const csv = include(groupObservationFile(details, `图${source.figureNumber}`), true);
        const figureGroupObservations = { ...details, path: csv.name, digest: csv.digest, source };
        figureGroupObservationIndex = { ...fileIndex(csv), source, group: details.group, csvReadingGuide: groupObservationReadingGuide,
          old: details.old, next: details.next, beforeEffectiveRows: details.beforeEffectiveRows, afterEffectiveRows: details.afterEffectiveRows };
        scope = { ...scope, figureGroupObservations };
      }
      let overallObservationIndex: Record<string, unknown> | undefined;
      if (selection.overallObservations !== undefined) {
        const selected = kernelRecord(selection.overallObservations, ["responseId", "bindingId"]);
        agentId(selected.responseId); agentId(selected.bindingId);
        const claim = projection.authorClaimBindings?.find(entry => entry.responseId === selected.responseId &&
          entry.binding.id === selected.bindingId) ?? agentFail("relation_mismatch");
        if (claim.status === "unavailable" || claim.reasons.includes("author_reply_binding_changed")) agentFail("opinion_binding_changed");
        const association = projection.authorAssociations?.find(entry => entry.id === claim.binding.referenceId &&
          claim.itemIds.includes(entry.itemId)) ?? agentFail("relation_mismatch");
        const fact = association.fact;
        if (fact.kind !== "word_follow_up_overall_statistics" || !("oldSourceRef" in fact) || !("newSourceRef" in fact))
          agentFail("relation_mismatch");
        const details = analysisTableJoinOverallObservationDetails(this.materials,
          { resultRef: fact.oldSourceRef, newSourceRef: fact.newSourceRef });
        const csv = include(groupObservationFile(details, "正式答复"));
        const statisticsFile = (ref: ResultsSourceRef, side: string) => {
          if (ref.output.name !== "statistics.json") agentFail("relation_mismatch");
          const output = file(`总体统计依据/${side}/statistics.json`, this.runs.candidateText(ref.runId, ref.output.candidateId));
          if (output.digest !== ref.output.digest || output.bytes !== ref.output.bytes) agentFail("source_changed");
          return include(output);
        };
        const oldStatistics = statisticsFile(fact.oldSourceRef, "前侧"), nextStatistics = statisticsFile(fact.newSourceRef, "后侧");
        const summarize = (side: "before" | "after") => {
          let effectiveRows = 0, sum = 0;
          for (const row of details.rows) if (row[side].counted) {
            const value = row[side].value;
            if (value === null) agentFail("result_unproven");
            effectiveRows++; sum += value;
          }
          if (!Number.isFinite(sum)) agentFail("result_unproven");
          return { effectiveRows, sum, mean: effectiveRows ? sum / effectiveRows : null };
        };
        const statistics = { old: fileIndex(oldStatistics), next: fileIndex(nextStatistics) },
          beforeSummary = summarize("before"), afterSummary = summarize("after");
        if (beforeSummary.effectiveRows !== details.beforeEffectiveRows || afterSummary.effectiveRows !== details.afterEffectiveRows)
          agentFail("result_unproven");
        const overallObservations: OverallObservationPreview = { ...details, path: csv.name, digest: csv.digest,
          itemId: association.itemId, responseId: claim.responseId, bindingId: claim.binding.id,
          associationId: association.id, binding: claim.binding, statistics, beforeSummary, afterSummary };
        overallObservationIndex = { ...fileIndex(csv), itemId: association.itemId, responseId: claim.responseId,
          bindingId: claim.binding.id, associationId: association.id, binding: claim.binding, replyRevision: projection.replies,
          csvReadingGuide: { ...groupObservationReadingGuide,
            observedValue: "观测值为空表示数值缺失；有数值时是否进入该侧总体均值，请看对应的计入列。",
            groupStatus: "未匹配对照记录表示该观测没有匹配到对照记录；缺失表示匹配后分组为空；实际组名表示该侧匹配后的分组字段。" },
          old: details.old, next: details.next, beforeEffectiveRows: details.beforeEffectiveRows, afterEffectiveRows: details.afterEffectiveRows,
          beforeSummary, afterSummary, statistics };
        scope = { ...scope, overallObservations };
      }
      let unitsIndex: Record<string, unknown> | undefined;
      if (selection.unitsObservations !== undefined) {
        const { responseId, bindingId } = kernelRecord(selection.unitsObservations, ["responseId", "bindingId"]);
        agentId(responseId); agentId(bindingId);
        const claim = projection.authorClaimBindings?.find(row => row.responseId === responseId &&
          row.binding.id === bindingId) ?? agentFail("relation_mismatch");
        if (claim.status === "unavailable" || claim.reasons.includes("author_reply_binding_changed")) agentFail("opinion_binding_changed");
        const association = projection.authorAssociations?.find(row => row.id === claim.binding.referenceId &&
          claim.itemIds.includes(row.itemId)) ?? agentFail("relation_mismatch");
        const { fact } = association;
        if (fact.kind !== "analysis_units") agentFail("relation_mismatch");
        const units = frozenUnits(this.materials, fact);
        const { sourceRef, observation, reference, subjectField, effectiveRows, distinctSubjects, supplement } = units;
        const header = ["观测记录号", "主体标识", "观测值", "分组", "对照表记录号", "计入状态", "重复于记录号"];
        const rows = units.rows.map(r => [r.sourceRecord, r.subject ?? "", r.value ?? "", r.group ?? "", r.referenceRecord ?? "",
          r.status, r.duplicateOf ?? ""]);
        const csv = (name: string, values: (string | number)[][]) => include(file("统计口径/" + name + ".csv",
          "\uFEFF" + values.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n"));
        const records = csv("观测与计入状态", [header, ...rows]);
        const subjects = csv("主体贡献", [["主体标识", "有效观测数", "主体内均值"],
          ...units.subjects.map(s => [s.subject, s.effectiveRows, s.mean ?? ""])]);
        const numbers = (n: number | null) => n === null ? "—" : String(Number(n.toPrecision(14)));
        const methods = include(file("统计口径/统计口径对照.md", [
          "# 统计口径对照", "", unitCaption(fact), "",
          "按记录计算时，每条有效观测权重相同。分母为 " + String(effectiveRows) + " 条有效观测。",
          ...(supplement ? ["", "补充计算先在各主体内对有效观测求均值，再对 " + String(distinctSubjects) +
            " 个主体的均值等权平均。两种算法使用同一批有效观测。主体等权均值减去按记录计算的均值为 " +
            numbers(supplement.difference) + "。", "", "补充计算记录 " + supplement.candidateId + " · " + supplement.digest] : []),
          "", "主体标识数不代表独立样本量。仅 included 计入均值。duplicate 为排除的重复观测，missing_value 为缺失数值。",
          "", "输入 " + units.inputName + " · " + sourceRef.input.revisionId,
          "数值字段 " + units.method.variables.value + " · 主体字段 " + (subjectField ?? "未指定"),
          "原始观测 " + (observation?.revisionId ?? sourceRef.input.revisionId) + " · 数据记录号从 1 开始，不含表头。",
          ...(reference ? ["对照表 " + reference.name + " · " + reference.revisionId] : []),
          "原始运行 " + sourceRef.runId + " · " + sourceRef.output.name + " · " + sourceRef.output.digest,
          "准备快照 " + units.preparedDigest, "正式答复 " + projection.replies.revisionId, "",
        ].join("\n")));
        const basis = { ...fileIndex(records), itemId: association.itemId, associationId: association.id, responseId, bindingId };
        scope = { ...scope, unitsObservations: basis };
        unitsIndex = { ...basis, binding: claim.binding, fact, observation, reference, inputRows: units.inputRows,
          preparedDigest: units.preparedDigest, subjectOrigin: units.subjectOrigin, duplicateRows: units.excludedDuplicates,
          missingValues: units.missingValues, missingSubjects: units.missingSubjects, missingGroups: units.missingGroups,
          unmatchedRows: units.unmatchedRows, scopeRows: units.scopeRows, recordDenominator: effectiveRows,
          ...(supplement ? { subjectDenominator: distinctSubjects, operation: "sestina-subject-means/1.0.0" } : {}),
          contributions: fileIndex(subjects), methods: fileIndex(methods), textEscaping: groupObservationReadingGuide.spreadsheetTextEscaping };
      }
      const revisionIndex = { format: "sestina-revision-delivery", schemaVersion: "1.0.0",
        ...(unitsIndex ? { unitsObservations: unitsIndex } : {}),
        manuscript: { manuscriptId: v.manuscriptId, draftId: v.draftId, artifactId: adoption.artifactId, revisionId: adoption.revisionId, receiptId: adoption.receiptId },
        ...projection, ...(groupObservationIndex ? { groupObservations: groupObservationIndex } : {}),
        ...(figureGroupObservationIndex ? { figureGroupObservations: figureGroupObservationIndex } : {}),
        ...(overallObservationIndex ? { overallObservations: overallObservationIndex } : {}), files: linked.map(fileIndex) };
      return { projection, wordReplySelection, scope, revisionIndex, extras, frozenScope, replyText };
    };
    if (v.revisionDelivery && typeof v.revisionDelivery === "object" && "entries" in v.revisionDelivery) {
      const options = revisionOptions(v.revisionDelivery);
      if (options.correction && selected.length) agentFail("relation_mismatch");
      if (options.tracked) trackedPlan = planTrackedDelivery(this.manuscripts, exportProjection, options);
      const scopes = options.entries.map((entry, index) => prepareScope({ ...entry,
        ...(index === 0 && options.figureGroupObservations ? { figureGroupObservations: options.figureGroupObservations } : {}) }, index + 1));
      const first = scopes[0] ?? agentFail("invalid_record");
      const manuscript = { manuscriptId: adoption.manuscriptId, draftId: adoption.draftId, artifactId: adoption.artifactId,
        revisionId: adoption.revisionId, receiptId: adoption.receiptId };
      const rounds = [...new Set(scopes.map(row => row.projection.roundCandidateId))];
      const entries: DeliveryPreviewEntry[] = scopes.map(({ scope, frozenScope, replyText, revisionIndex }) => {
        const { figureGroupObservations, ...entry } = scope;
        void figureGroupObservations;
        return { ...entry, ...frozenScope, replyText, files: revisionIndex.files };
      });
      const history = new KernelOpinionDocx(this.db, this.projectId);
      const correction = options.correction ? correctionDelivery(this,options,manuscript,document,csvCell) : undefined;
      const numbered = options.correction?.numberedReferences === true;
      const responseDocument: RevisionResponseDocument = { options: options.document, manuscript, manuscriptTitle: document.title,
        ...(trackedPlan?.changes.length ? { manuscriptChanges: trackedPlan.changes } : {}),
        entries: entries.map(entry => ({
          roundCandidateId: entry.roundCandidateId, roundId: entry.roundId, roundTitle: `意见轮次 ${rounds.indexOf(entry.roundCandidateId) + 1}`,
          replies: entry.replies, matrix: entry.matrix, replyText: entry.replyText,
          ...(entry.groupObservations ? { groupObservations: responseObservation(this.db, this.projectId, entry.groupObservations) } : {}),
          ...(entry.overallObservations ? { overallObservations: responseObservation(this.db, this.projectId, entry.overallObservations) } : {}),
          items: entry.items.map(({ itemId, source, summary, original, disposition, location, responses, followUp, target }) => {
            const previous: string[] = [];
            let originalQuestion: string | undefined;
            let sectionId = target.status === "unlocated" ? undefined : target.structured?.sectionId;
            if (followUp) {
              const root = entries.filter(row => row.roundCandidateId === entry.roundCandidateId)
                .flatMap(row => row.items).find(row => row.itemId === followUp.originalItemId);
              if (root && root.target.status !== "unlocated") {
                sectionId ??= root.target.structured?.sectionId;
                location ||= root.location;
              }
              const thread = history.readFollowUp({ candidateId: entry.roundCandidateId, draftId: entry.replyDraftCandidateId, itemId });
              originalQuestion = thread.original.text;
              const position = thread.messages.findIndex(message => message.paragraphId === followUp.followUpParagraphId &&
                message.durableId === followUp.followUpDurableId);
              if (position < 0) agentFail("relation_mismatch");
              // Earlier exports included only the selected messages. Explicit
              // history includes every prior message, through this question.
              const selected = entries.filter(row => row.roundCandidateId === entry.roundCandidateId);
              if (options.document.includeHistory || legacyResponse) for (const message of thread.messages.slice(0, position)) {
                const chosen = !legacyResponse || (message.replyRevisionId
                  ? selected.some(row => row.replies.revisionId === message.replyRevisionId)
                  : selected.some(row => row.items.some(item => item.followUp
                    ? item.followUp.followUpParagraphId === message.paragraphId && item.followUp.followUpDurableId === message.durableId
                    : item.itemId === followUp.originalItemId && message.durableId === followUp.rootDurableId)));
                if (chosen) previous.push([message.author, message.text].filter(Boolean).join("　"));
              }
            }
            const section = document.sections.find(row => row.id === sectionId);
            return { itemId, source, summary, original, disposition, isFollowUp: Boolean(followUp),
              ...(followUp ? { originalItemId: followUp.originalItemId, originalQuestion } : {}),
              location: [section?.title, numbered ? readableWording(location) : location].filter(Boolean).join("　"),
              ...(previous.length ? { previous } : {}),
              responses: responses.map(({ responseId, text, evidence, calibrationStatus }) => ({ responseId, text,
                evidence: numbered && correction
                  ? [...evidence.filter(line => line !== disposition.reason), ...correction.responseEvidence] : evidence,
                calibrationStatus })) };
          }), attachments: entry.files.slice(3).map(row => row.path) })) };
      const paragraphs = revisionResponseParagraphs(responseDocument);
      const summary = ["# 所选意见与正式答复汇总", "", "按本次选择顺序列出。各份已采纳矩阵的所选范围见对应文件。", "",
        ...entries.flatMap((entry, i) => [`## ${i + 1}. ${entry.items.map(row => row.summary).join("、")}`, "",
          ...entry.items.flatMap(item => [item.original, "", item.disposition.reason, ""]),
          `[正式答复](${entry.files[0]?.path}) · [对应矩阵](${entry.files[1]?.path})`, ""])].join("\n");
      const markdown = legacyResponse ? renderLegacyRevisionMarkdown(responseDocument) : renderRevisionMarkdown(responseDocument);
      const extras = [file("逐条回复.md", markdown), file("意见与答复汇总.md", summary),
        ...scopes.flatMap(row => row.extras)];
      const indexedEntries = scopes.map(({ revisionIndex, frozenScope, replyText }) => {
        const { format, schemaVersion, manuscript, figureGroupObservations, ...entry } = revisionIndex;
        void format; void schemaVersion; void manuscript; void figureGroupObservations;
        return { ...entry, ...frozenScope, replyText };
      });
      if (correction) extras.push(...correction.files.map(f => file(f.name, f.text)));
      const extended = !!correction || options.wordReplies?.threads !== undefined || options.entries.some(entry => entry.unitsObservations);
      const revisionIndex = { format: "sestina-revision-delivery", schemaVersion: extended ? "2.1.0" : "2.0.0", projectId: this.projectId, manuscript,
        ...(!legacyResponse ? { manuscriptTitle: document.title } : {}), document: options.document, selection: options, entries: indexedEntries,
        ...(correction ? {correction:correction.index} : {}),
        ...(first.revisionIndex.figureGroupObservations ? { figureGroupObservations: first.revisionIndex.figureGroupObservations } : {}),
        files: extras.map(fileIndex) };
      revisionDelivery = { ...first.scope, entries, document: options.document, responseDocument: { ...responseDocument, paragraphs } };
      if (options.wordReplies) {
        const { complete, ...preview } = prepareRevisionWord(this.db, this.projectId, this.manuscripts, exportProjection, options.wordReplies, scopes);
        revisionDelivery = { ...revisionDelivery, ...preview, ...(options.wordReplies.threads ? {} :
          { wordReplyRevisionId: options.wordReplies.replyRevisionId ?? first.scope.replies.revisionId }) };
        if (complete) completeWordReplyExport = ordinaryDocx => {
          const { name, bytes, details } = complete(ordinaryDocx);
          const word = binaryFile(name, Buffer.from(bytes).toString("base64"), createHash("sha256").update(bytes).digest("hex"), bytes.byteLength, docxMimeType);
          const finalIndex = file(revisionIndexName, JSON.stringify({ ...revisionIndex, files: [...revisionIndex.files, fileIndex(word)], ...details }, null, 2));
          return [...files.map(entry => entry.name === revisionIndexName ? finalIndex : entry), word];
        };
      }
      files.push(...extras, file(revisionIndexName, JSON.stringify(revisionIndex, null, 2)));
      issues.push(...new Set(scopes.flatMap(row => row.projection.issues)));
    } else if (v.revisionDelivery !== undefined) {
      const selection = kernelRecord(v.revisionDelivery, ["replies", "matrix", "reportIds", "wordReplies", "groupObservations", "figureGroupObservations", "overallObservations"]);
      const { projection, wordReplySelection, scope, revisionIndex, extras } = prepareScope(selection);
      revisionDelivery = scope;
      if (selection.wordReplies !== undefined) {
        const requested = kernelRecord(selection.wordReplies, ["author", "mode", "sourceCandidateId", "deliveryIndex"]);
        const transfer = requested.mode === "selected_manuscript";
        if (transfer ? requested.author !== undefined || requested.sourceCandidateId === undefined || requested.deliveryIndex === undefined
          : requested.mode !== undefined || requested.sourceCandidateId !== undefined || requested.deliveryIndex !== undefined)
          agentFail("invalid_record");
        const selectedAuthor = transfer ? wordThreadTransferAuthor(requested.deliveryIndex) : requested.author;
        if (typeof selectedAuthor !== "string" || !selectedAuthor.trim() || selectedAuthor.length > 128 ||
          Array.from(selectedAuthor).some(char => char.charCodeAt(0) < 32) || /[\u007f\uFFFE\uFFFF]/u.test(selectedAuthor) || !selectedAuthor.isWellFormed())
          agentFail("word_reply_author_required");
        const author = selectedAuthor.trim();
        const opinionDocx = new KernelOpinionDocx(this.db, this.projectId);
        const resolved = selectWordReplyDelivery(this.manuscripts, wordReplySelection, comment => {
          const link = comment.followUp;
          if (!link) agentFail("relation_mismatch");
          const checked = opinionDocx.readFollowUp({ candidateId: projection.roundCandidateId, draftId: projection.replyDraftCandidateId, commentId: comment.id });
          const returned = this.manuscripts.externalWordReplySource(checked.returned.candidateId);
          const firstReplies = checked.root.replies.filter(reply => reply.paragraphId === link.firstReplyParagraphId && reply.durableId === link.firstReplyDurableId);
          const firstReply = firstReplies[0];
          const followUpIndex = checked.root.replies.findIndex(reply => reply.paragraphId === checked.followUp.paragraphId && reply.durableId === checked.followUp.durableId);
          if (firstReplies.length !== 1 || !firstReply || followUpIndex < 0) agentFail("relation_mismatch");
          return { source: { snapshotCandidateId: checked.returned.candidateId, name: checked.returned.name, digest: checked.returned.digest },
            bytes: returned.rawBytes, parentCommentId: checked.root.parentCommentId, quote: checked.root.quote, commentText: checked.root.commentText,
            firstReply: { ...checked.firstReply, author: firstReply.author },
            ...(checked.priorRound ? { priorRound: checked.priorRound } : {}),
            followUp: { commentId: checked.followUp.commentId, text: checked.followUp.text, author: checked.followUp.author },
            reference: link, laterReplies: checked.root.replies.slice(followUpIndex + 1).map(reply => ({ text: reply.text, author: reply.author })) };
        }, author);
        const finishWithWord = (name: string, bytes: Uint8Array, details: Record<string, unknown>) => {
          const buffer = Buffer.from(bytes);
          const wordFile: ManuscriptHandoffFile = { name, encoding: "base64", mimeType: docxMimeType,
            base64: buffer.toString("base64"), digest: createHash("sha256").update(buffer).digest("hex"), bytes: buffer.length };
          const finalIndex = file(revisionIndexName, JSON.stringify({ ...revisionIndex, files: [...revisionIndex.files, fileIndex(wordFile)], ...details }, null, 2));
          return [...files.map(entry => entry.name === revisionIndexName ? finalIndex : entry), wordFile];
        };
        const { source, items, bytes: sourceBytes } = resolved;
        const targets = items.filter(item => item.status === "ready");
        if (transfer) {
          const wordThreadTransfer = previewWordThreadTransfer(this.manuscripts, exportProjection, requested.sourceCandidateId,
            requested.deliveryIndex, projection, resolved);
          revisionDelivery = { ...revisionDelivery, wordThreadTransfer };
          const ready = wordThreadTransfer.items.filter(item => item.status === "ready");
          if (ready.length && ready.length === wordThreadTransfer.items.length) completeWordReplyExport = ordinaryDocx => {
            if (!ordinaryDocx) agentFail("revision_delivery_documents_required");
            const bytes = transferWordCommentThreads(ordinaryDocx, ready);
            return finishWithWord(manuscriptWordThreadFilename, bytes, { wordThreadTransfer: {
              path: manuscriptWordThreadFilename, targetRevisionId: adoption.revisionId, source: wordThreadTransfer.source,
              ordinaryDocxDigest: createHash("sha256").update(ordinaryDocx).digest("hex"),
              items: ready.map(({ itemId, messages, ...location }) => {
                const reply = targets.find(item => item.itemId === itemId) ?? agentFail("relation_mismatch");
                return { itemId, ...location, responseId: reply.responseId, replyRevisionId: reply.replyRevisionId,
                  ...(reply.followUp ? { followUp: indexWordFollowUpReply(reply.followUp, reply,
                    projection.authorClaimBindings ?? [], projection.authorAssociations ?? []) } : {}),
                  messages: messages.map(({ paragraphId, durableId, author }) => ({ paragraphId, durableId, author })) };
              }),
            } });
          };
        } else {
          revisionDelivery = { ...revisionDelivery, wordReplies: { author, items, ...(source ? { source } : {}) } };
        }
        if (!transfer && source && sourceBytes && targets.length) {
          completeWordReplyExport = () => {
            const bytes = addWordCommentReplies(sourceBytes, targets.map(({ parentCommentId, quote, commentText, replyText }) =>
              ({ parentCommentId, quote, commentText, replyText, author })));
            const conversations = inspectWordCommentConversations(bytes);
            return finishWithWord(wordReplyFilename, bytes, {
              wordReplies: { path: wordReplyFilename, source, author, items: targets.map(({ itemId, parentCommentId, responseId, replyRevisionId, replyText, followUp }) =>
                {
                  const matches = conversations.filter(conversation => conversation.parentCommentId === parentCommentId);
                  const written = matches[0]?.replies.at(-1);
                  if (matches.length !== 1 || !written?.supported || written.text !== replyText || written.author !== author)
                    agentFail("word_reply_delivery_unavailable");
                  const wordMessage = { commentId: written.commentId, paragraphId: written.paragraphId, durableId: written.durableId, author: written.author };
                  return { itemId, parentCommentId, responseId, replyRevisionId, wordMessage,
                    ...(followUp ? { followUp: indexWordFollowUpReply(followUp, { itemId, responseId, replyRevisionId, replyText },
                      projection.authorClaimBindings ?? [], projection.authorAssociations ?? [], wordMessage) } : {}) };
                }) } });
          };
        }
      }
      files.push(...extras, file(revisionIndexName, JSON.stringify(revisionIndex, null, 2)));
      issues.push(...projection.issues);
    }
    // The same path and content validation is applied during preview and final archive creation.
    createManuscriptArchive(files);
    const frozen = { manuscriptId: String(v.manuscriptId), draftId: String(v.draftId), artifactId: adoption.artifactId,
      revisionId: adoption.revisionId, files, figureAssets, issues, excluded, bibliographyRecords, canRerun: false as const,
      ...(revisionDelivery ? { revisionDelivery } : {}) };
    const detail = frozen.revisionDelivery?.groupObservations;
    const figureDetail = frozen.revisionDelivery?.figureGroupObservations;
    const overallDetail = frozen.revisionDelivery?.overallObservations;
    const detailHash = <T extends GroupObservationDetails | OverallObservationDetails>(value: T) => {
      const { rows, ...rest } = value;
      return { ...rest, rowsDigest: kernelBytesHash(JSON.stringify(rows)) };
    };
    const hashInput = frozen.revisionDelivery?.entries ? { ...frozen, files: frozen.files.map(fileIndex),
      revisionDelivery: kernelBytesHash(JSON.stringify(frozen.revisionDelivery)) } : detail || figureDetail || overallDetail ? { ...frozen,
      files: frozen.files.map(entry => entry.name === detail?.path || entry.name === figureDetail?.path || entry.name === overallDetail?.path ? fileIndex(entry) : entry),
      revisionDelivery: { ...frozen.revisionDelivery, ...(detail ? { groupObservations: detailHash(detail) } : {}),
        ...(figureDetail ? { figureGroupObservations: detailHash(figureDetail) } : {}),
        ...(overallDetail ? { overallObservations: detailHash(overallDetail) } : {}) } } : frozen;
    const bound = trackedPlan ? { ...hashInput, tracked: { author: trackedPlan.author, baseline: trackedPlan.baseline.projectionHash,
      target: trackedPlan.target.projectionHash, sources: trackedPlan.sources } } : hashInput;
    return { preview: { ...frozen, previewHash: kernelHash(bound), choices }, completeWordReplyExport, trackedPlan };
  }
}
