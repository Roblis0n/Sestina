import { agentFail, agentId, kernelBytesHash, kernelHash, kernelText } from "@sestina/research";
import { parseHandoffAttachment, type KernelManuscriptHandoff } from "./kernel-manuscript-handoff.js";
import type { RevisionDeliveryManifestFile } from "./kernel-revision-deliveries.js";
import { revisionOptions, type RevisionDeliverySelection } from "./kernel-revision-selection.js";
import { KernelOpinions } from "./kernel-opinions.js";
import { wordEnvelope, wordManuscript } from "./kernel-word-history.js";
import { checkTrackedArchive, trackedNames } from "./kernel-tracked-delivery.js";
import { createHash } from "node:crypto";

type RecordValue = Record<string, unknown>;
const revisionPath = "返修来源与版本索引.json", manuscriptPath = "来源与运行索引.json";
function record(input: unknown): RecordValue {
  if (!input || typeof input !== "object" || Array.isArray(input)) agentFail("revision_index_invalid");
  return input as RecordValue;
}
function list(input: unknown) {
  if (!Array.isArray(input) || input.length > 2048) agentFail("revision_index_invalid");
  return input.map(record);
}
function exact(a: unknown, b: unknown) {
  if (a === b) return;
  if (a === undefined || b === undefined || kernelHash(a) !== kernelHash(b)) agentFail("revision_index_mismatch");
}
function legacyOptions(index: RecordValue) {
  const reports = list(index.reports).filter(row => row.included === true).map(row => row.reportId);
  const group = index.groupObservations && record(index.groupObservations);
  const overall = index.overallObservations && record(index.overallObservations);
  const figure = index.figureGroupObservations && record(index.figureGroupObservations);
  const word = index.wordReplies && record(index.wordReplies);
  return revisionOptions({ entries: [{ replies: index.replies, matrix: index.matrix, reportIds: reports,
    ...(group ? { groupObservations: { itemId: record(group).itemId, responseId: record(group).responseId,
      resultRef: record(record(group).old).sourceRef, newSourceRef: record(record(group).next).sourceRef, group: record(group).group } } : {}),
    ...(overall ? { overallObservations: { responseId: record(overall).responseId, bindingId: record(overall).bindingId } } : {}) }],
    ...(figure ? { figureGroupObservations: { blockId: record(record(figure).source).blockId, group: record(figure).group } } : {}),
    ...(word ? { wordReplies: { author: record(word).author, replyRevisionId: record(index.replies).revisionId } } : {}),
    document: { name: "已导入的返修包", description: "", title: "逐条回复", preface: "", groupBy: "none",
      includeLocation: true, includeEvidence: true, includeAttachments: true, docx: false, pdf: false } });
}

/** A local file digest alone does not identify a formal reply. Resolve every
 * receipt and exact historical scope against this project before registration. */
export function verifyDeliveryHistory(handoff: KernelManuscriptHandoff, rawIndex: unknown, rawManuscript: unknown,
  files: RevisionDeliveryManifestFile[], rawSelection?: unknown, trackedInputs?: unknown) {
  const index = record(rawIndex), manuscriptIndex = record(rawManuscript), modern = index.schemaVersion === "2.0.0" || index.schemaVersion === "2.1.0";
  if (index.format !== "sestina-revision-delivery" || !modern && index.schemaVersion !== "1.0.0" ||
    modern && index.projectId !== handoff.projectId || index.projectId !== undefined && index.projectId !== handoff.projectId ||
    manuscriptIndex.format !== "sestina-manuscript-handoff" || manuscriptIndex.schemaVersion !== "1.1.0") agentFail("revision_index_invalid");
  const found = new Map(files.map(row => [row.path, row]));
  const declared = new Set([revisionPath, manuscriptPath]);
  for (const [path, manifest] of [[revisionPath, index], [manuscriptPath, manuscriptIndex]] as const) {
    const raw = JSON.stringify(manifest, null, 2);
    if (Buffer.byteLength(raw) > 8 * 1024 * 1024 || found.get(path)?.digest !== kernelBytesHash(raw)) agentFail("revision_index_mismatch");
    const paths = new Set<string>();
    for (const file of list(manifest.files)) {
      kernelText(file.path, 1024);
      const item = found.get(file.path);
      if (!item || paths.has(file.path) || item.digest !== file.digest || item.bytes !== file.bytes) agentFail("revision_index_mismatch");
      paths.add(file.path); declared.add(file.path);
    }
  }
  if (declared.size !== files.length) agentFail("revision_index_mismatch");
  const manuscript = wordManuscript(index.manuscript);
  exact(manuscript, wordManuscript(manuscriptIndex.manuscript));
  const { manuscriptId, draftId, artifactId, revisionId } = manuscript;
  const attachments = list(manuscriptIndex.attachments).map(row => {
    const { relation, path, digest, bytes, ...ref } = row;
    void relation;
    if (typeof path !== "string" || found.get(path)?.digest !== digest || found.get(path)?.bytes !== bytes) agentFail("revision_index_mismatch");
    return parseHandoffAttachment(ref);
  });
  const options = modern ? revisionOptions(index.selection) : legacyOptions(index);
  const selection: RevisionDeliverySelection = { manuscriptId, draftId, artifactId, revisionId, attachments, revisionDelivery: options };
  const { entries, document, wordReplies, figureGroupObservations } = options;
  const legacy = { ...entries[0], ...(figureGroupObservations ? { figureGroupObservations } : {}) };
  const issues: string[] = [];
  if (rawSelection !== undefined) {
    const original = record(rawSelection), request = record(original.revisionDelivery);
    if (modern) exact({ ...original, revisionDelivery: revisionOptions(request) }, selection);
    else {
      const { wordReplies: originalWord, ...rest } = request;
      exact({ ...original, revisionDelivery: rest }, { ...selection, revisionDelivery: legacy });
      if (originalWord && wordReplies) exact(originalWord, { author: wordReplies.author });
    }
  }
  if (!modern) {
    issues.push("旧版返修包没有答复文档设置，重开时使用默认设置。");
    if (index.wordThreadTransfer) issues.push("旧版含批注稿件保留在原包中，继续写入时请重新指定该稿件。");
  } else exact(document, index.document);
  const preview = modern && document.includeHistory === undefined && index.manuscriptTitle === undefined
    ? handoff.previewLegacyResponse(selection)
    : handoff.preview(modern ? selection : { ...selection, revisionDelivery: legacy });
  const expectedIndex = (path: string) => {
    const file = preview.files.find(row => row.name === path);
    if (!file?.text) agentFail("revision_index_invalid");
    return record(JSON.parse(file.text));
  };
  const rebuilt = expectedIndex(revisionPath), base = expectedIndex(manuscriptPath);
  exact(rebuilt.schemaVersion, index.schemaVersion);
  exact(rebuilt.manuscript, index.manuscript);
  if (modern) exact(rebuilt.manuscriptTitle, index.manuscriptTitle);
  exact(base.manuscript, manuscriptIndex.manuscript);
  exact(base.attachments, manuscriptIndex.attachments);
  exact(rebuilt.figureGroupObservations, index.figureGroupObservations);
  exact(rebuilt.correction, index.correction);
  for (const key of ["references", "figures", "executions", "selection", "terminology", "derivedBlockSources"]) exact(base[key], manuscriptIndex[key]);
  const entriesInArchive = modern ? list(index.entries) : [index], resolved = modern ? list(rebuilt.entries) : [rebuilt];
  if (entriesInArchive.length !== resolved.length) agentFail("revision_index_mismatch");
  for (const [position, frozen] of entriesInArchive.entries()) {
    const current = resolved[position] ?? agentFail("revision_index_mismatch");
    for (const key of ["replies", "matrix", "itemIds", "selectedItems", "roundCandidateId", "replyDraftCandidateId", "matrixDraftCandidateId",
      "replyDigest", "matrixDigest", "authorAssociations", "authorAssociationHistory", "responseBindingHistory",
      "groupObservations", "overallObservations", "unitsObservations", ...(modern ? ["files", "items", "replyText", "roundId", "opinionManuscript"] : [])])
      exact(current[key], frozen[key]);
    const claims = (value: unknown) => list(value ?? []).map(({ responseId, itemIds, binding }) => ({ responseId, itemIds, binding }));
    exact(claims(current.authorClaimBindings), claims(frozen.authorClaimBindings));
    const reports = (value: unknown) => list(value).map(({ statuses, ...ref }) => { void statuses; return ref; });
    exact(reports(current.reports), reports(frozen.reports));
  }
  const expectedPaths = new Set(preview.files.map(row => row.name));
  if (options.tracked) {
    const { ordinary, discussion } = record(trackedInputs);
    if (!(ordinary instanceof Uint8Array) || !index.tracked || !!discussion !== (wordReplies?.mode === "selected_manuscript") ||
        discussion !== undefined && !(discussion instanceof Uint8Array)) agentFail("revision_index_mismatch");
    if (discussion && createHash("sha256").update(discussion).digest("hex") !== found.get("所选稿件（含原批注）.docx")?.digest)
      agentFail("revision_index_mismatch");
    const projection = handoff.manuscripts.exportProjection({ manuscriptId, draftId, artifactId, revisionId });
    const tracked = checkTrackedArchive(handoff.manuscripts, options, projection, index.tracked, ordinary, discussion);
    exact(found.get("研究稿件.docx")?.digest, tracked.cleanDigest);
    exact(found.get(trackedNames.clean)?.digest, tracked.cleanDigest);
    exact(found.get(trackedNames.tracked)?.digest, tracked.trackedDigest);
    exact(found.get(trackedNames.discussion)?.digest, tracked.trackedDiscussionDigest);
    expectedPaths.add(trackedNames.clean);
    expectedPaths.add(trackedNames.tracked);
    if (tracked.trackedDiscussionDigest) expectedPaths.add(trackedNames.discussion);
  } else if (index.tracked !== undefined || trackedInputs !== undefined) agentFail("revision_index_mismatch");
  for (const file of preview.files) {
    const actual = found.get(file.name);
    if (!actual) agentFail("revision_index_mismatch");
    if (file.name === revisionPath || file.name === manuscriptPath) continue;
    if (file.digest !== actual.digest || file.bytes !== actual.bytes) {
      // The explanatory note is explicitly tied to the source status at export.
      if (file.name === "交接说明.md") issues.push("交接说明反映交付当时的来源状态。");
      else agentFail("revision_index_mismatch");
    }
  }
  const wordReadyItemIds: string[] = [];
  if (index.wordReplies || index.wordThreadTransfer) {
    const envelope = wordEnvelope(index, handoff.projectId);
    expectedPaths.add(envelope.name);
    for (const { row, entry, originalItemId } of envelope.rows) {
      const selected = preview.revisionDelivery?.entries?.find(item => item.replies.revisionId === row.replyRevisionId) ?? preview.revisionDelivery;
      agentId(row.responseId);
      if (!selected || selected.replies.revisionId !== row.replyRevisionId || !selected.itemIds.includes(String(row.itemId)) ||
        entry.replyDigest !== selected.replyDigest) agentFail("revision_index_mismatch");
      const scope = modern ? preview.revisionDelivery?.entries?.find(item => item.replies.revisionId === row.replyRevisionId)?.items :
        new KernelOpinions(handoff.db, handoff.projectId).deliverySelection({ manuscriptId, draftId, artifactId, revisionId,
          replies: entry.replies, matrix: entry.matrix, reportIds: [] }).frozenScope.items;
      const matched = scope?.find(item => item.itemId === row.itemId && item.responses.some(response => response.responseId === row.responseId));
      if (!matched || (matched.followUp?.originalItemId ?? matched.itemId) !== originalItemId) agentFail("revision_index_mismatch");
      wordReadyItemIds.push(originalItemId);
    }
  } else if (wordReplies) agentFail("revision_index_mismatch");
  if (manuscriptIndex.documentExports) {
    const exports = record(manuscriptIndex.documentExports);
    exact(exports.artifactId, artifactId); exact(exports.revisionId, revisionId);
    for (const file of list(exports.files)) {
      if (typeof file.path !== "string" || !/^(研究稿件|逐条回复)\.(docx|pdf)$/u.test(file.path) ||
        found.get(file.path)?.digest !== file.digest || found.get(file.path)?.bytes !== file.bytes) agentFail("revision_index_mismatch");
      expectedPaths.add(file.path);
    }
  }
  if (modern) for (const format of ["docx", "pdf"] as const)
    if (document[format] !== found.has("逐条回复." + format)) agentFail("revision_index_mismatch");
  if (files.some(file => !expectedPaths.has(file.path))) agentFail("revision_index_mismatch");
  return { selection, issues, wordReadyItemIds };
}
