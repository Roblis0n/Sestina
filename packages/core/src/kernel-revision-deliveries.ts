import { randomUUID } from "node:crypto";
import {
  AgentFault, KernelFault, agentFail, agentId, agentInt, kernelBytesHash, kernelHash, kernelRecord, kernelSha, kernelText, kernelTime,
} from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";
import { KernelMaterials, MaterialFault, withMaterialVerificationScope } from "./kernel-materials.js";
import { KernelManuscripts } from "./kernel-manuscripts.js";
import { KernelManuscriptHandoff, parseHandoffAttachment } from "./kernel-manuscript-handoff.js";
import { KernelOpinions } from "./kernel-opinions.js";
import { revisionOptions, type RevisionDeliverySelection } from "./kernel-revision-selection.js";
import { verifyDeliveryHistory } from "./kernel-revision-import.js";

export type { RevisionDeliverySelection } from "./kernel-revision-selection.js";
export interface RevisionDeliveryManifestFile { path: string; digest: string; bytes: number }
export interface RevisionDeliveryDraft {
  draftId: string; version: number; updatedAt: string; selection: RevisionDeliverySelection; issues: string[];
}
export interface RevisionDeliveryHistory {
  historyId: string; createdAt: string; selection: RevisionDeliverySelection; files: RevisionDeliveryManifestFile[];
  archivePath: string; archiveDigest: string; archiveBytes: number; source: "import" | "export"; issues: string[];
  wordReadyItemIds?: string[];
}
export interface RevisionDeliveryWorkspace {
  manuscriptId: string;
  versions: { manuscriptId: string; draftId: string; artifactId: string; revisionId: string; receiptId: string;
    title: string; version: number; active: boolean; revisionDigest: string }[];
  items: ReturnType<KernelOpinions["deliveryDirectory"]>;
  drafts: RevisionDeliveryDraft[];
  history: RevisionDeliveryHistory[];
  issues: string[];
}
type Location = Pick<RevisionDeliveryHistory, "historyId" | "archivePath" | "archiveDigest" | "archiveBytes"> & { eventId?: string };
type Event = { kind: "draft"; value: RevisionDeliveryDraft } | { kind: "history"; value: RevisionDeliveryHistory }
  | { kind: "location"; value: Location };
const prefix = (id: string) => "revision-delivery:" + kernelHash(id).slice(0, 32) + ":";
function reason(error: unknown) {
  if (error instanceof MaterialFault) return error.reasons[0] ?? error.code;
  if (error instanceof AgentFault || error instanceof KernelFault) return error.code;
  if (error instanceof SyntaxError) return "corrupt_state";
  throw error;
}
function selection(input: unknown, draft = false): RevisionDeliverySelection {
  const row = kernelRecord(input, ["manuscriptId", "draftId", "artifactId", "revisionId", "attachments", "revisionDelivery"]);
  agentId(row.manuscriptId); agentId(row.draftId); agentId(row.artifactId); agentId(row.revisionId);
  if (!Array.isArray(row.attachments) || row.attachments.length > 128) agentFail("invalid_record");
  const attachments = row.attachments.map(parseHandoffAttachment);
  if (new Set(attachments.map(kernelHash)).size !== attachments.length) agentFail("invalid_record");
  return { manuscriptId: row.manuscriptId, draftId: row.draftId, artifactId: row.artifactId, revisionId: row.revisionId,
    attachments, revisionDelivery: revisionOptions(row.revisionDelivery, draft) };
}
function archive(row: Record<string, unknown>) {
  kernelText(row.archivePath, 32_768); kernelSha(row.archiveDigest); agentInt(row.archiveBytes, 33 * 1024 * 1024);
  if (!row.archiveBytes) agentFail("invalid_record");
  return { archivePath: row.archivePath, archiveDigest: row.archiveDigest, archiveBytes: row.archiveBytes };
}
function manifest(input: unknown): RevisionDeliveryManifestFile[] {
  if (!Array.isArray(input) || input.length < 4 || input.length > 2048) agentFail("invalid_record");
  const seen = new Set<string>();
  return input.map(value => {
    const file = kernelRecord(value, ["path", "digest", "bytes"]);
    kernelText(file.path, 1024); kernelSha(file.digest); agentInt(file.bytes, 32 * 1024 * 1024);
    const key = file.path.normalize("NFC").toLowerCase();
    if (seen.has(key) || /[\\:]/u.test(file.path) || file.path.split("/").some(part => !part || part === "." || part === "..")) agentFail("invalid_record");
    seen.add(key);
    return { path: file.path, digest: file.digest, bytes: file.bytes };
  });
}
function decode(input: unknown, projectId: string, manuscriptId: string): Event {
  const event = kernelRecord(input, ["schemaVersion", "projectId", "manuscriptId", "kind", "value"]);
  if (event.schemaVersion !== "1.0.0" || event.projectId !== projectId || event.manuscriptId !== manuscriptId) agentFail("corrupt_state");
  if (event.kind === "location") {
    const value = kernelRecord(event.value, ["historyId", "archiveDigest", "archiveBytes", "archivePath", "eventId"]);
    if (value.eventId !== undefined) agentId(value.eventId);
    agentId(value.historyId);
    return { kind: "location", value: { historyId: value.historyId, ...archive(value) } };
  }
  const value = kernelRecord(event.value, event.kind === "draft" ? ["draftId", "version", "updatedAt", "selection", "issues"] :
    ["historyId", "createdAt", "source", "archiveDigest", "archiveBytes", "archivePath", "files", "selection", "issues", "wordReadyItemIds"]);
  const selected = selection(value.selection, event.kind === "draft");
  if (selected.manuscriptId !== manuscriptId || !Array.isArray(value.issues) || !value.issues.every(issue => typeof issue === "string")) agentFail("corrupt_state");
  if (event.kind === "draft") {
    agentId(value.draftId); agentInt(value.version); kernelTime(value.updatedAt);
    if (!value.version) agentFail("corrupt_state");
    return { kind: "draft", value: { draftId: value.draftId, version: value.version, updatedAt: value.updatedAt, selection: selected, issues: value.issues } };
  }
  if (event.kind !== "history" || (value.source !== "export" && value.source !== "import")) agentFail("corrupt_state");
  agentId(value.historyId); kernelTime(value.createdAt);
  if (value.wordReadyItemIds !== undefined) {
    if (!Array.isArray(value.wordReadyItemIds) || value.wordReadyItemIds.length > 128 ||
      new Set(value.wordReadyItemIds).size !== value.wordReadyItemIds.length) agentFail("corrupt_state");
    value.wordReadyItemIds.forEach(id => { agentId(id); });
  }
  return { kind: "history", value: { historyId: value.historyId, createdAt: value.createdAt, source: value.source, selection: selected,
    ...(value.wordReadyItemIds ? { wordReadyItemIds: value.wordReadyItemIds } : {}),
    files: manifest(value.files), ...archive(value), issues: value.issues } };
}

/** Private managed records participate in existing source forgetting and
 * project recovery. No copied research files or ZIP bytes are persisted. */
export class KernelRevisionDeliveries {
  readonly materials: KernelMaterials;
  readonly manuscripts: KernelManuscripts;
  readonly handoff: KernelManuscriptHandoff;
  constructor(readonly db: StorageDatabase, readonly projectId: string) {
    this.materials = new KernelMaterials(db, projectId);
    this.manuscripts = new KernelManuscripts(db, projectId);
    this.handoff = new KernelManuscriptHandoff(db, projectId);
  }
  private events(manuscriptId: string) {
    const drafts = new Map<string, RevisionDeliveryDraft>(), history = new Map<string, RevisionDeliveryHistory>();
    const candidates = new Map<string, string>(), issues: string[] = [];
    const rows = this.db.all<{ candidate_id: string; request_id: string }>(
      "SELECT candidate_id,request_id FROM research_material_candidates WHERE project_id=? AND request_id LIKE ? AND status<>'forgotten' ORDER BY rowid",
      this.projectId, prefix(manuscriptId) + "%");
    for (const row of rows) {
      try {
        const { material } = this.materials.candidate(row.candidate_id);
        const text = this.materials.blob(material.original.digest, material.original.bytes).toString("utf8");
        const event = decode(JSON.parse(text), this.projectId, manuscriptId);
        if (row.request_id !== prefix(manuscriptId) + event.kind + ":" + kernelBytesHash(text)) agentFail("corrupt_state");
        if (event.kind === "draft") {
          const prior = drafts.get(event.value.draftId);
          if (prior && event.value.version <= prior.version) agentFail("corrupt_state");
          drafts.set(event.value.draftId, event.value);
        } else if (event.kind === "history") {
          if (history.has(event.value.historyId)) agentFail("corrupt_state");
          history.set(event.value.historyId, event.value);
          candidates.set(event.value.historyId, row.candidate_id);
        } else {
          const original = history.get(event.value.historyId);
          if (original?.archiveDigest !== event.value.archiveDigest || original.archiveBytes !== event.value.archiveBytes) agentFail("corrupt_state");
          history.set(original.historyId, { ...original, archivePath: event.value.archivePath });
        }
      } catch (error) { issues.push(reason(error)); }
    }
    return { drafts, history, candidates, issues };
  }
  private dependencies(input: RevisionDeliverySelection) {
    const ids = new Set<string>();
    const include = (ref: { artifactId: string; revisionId: string }) => {
      ids.add(this.materials.read({ artifactId: ref.artifactId, revisionId: ref.revisionId }).material.candidateId);
    };
    include(input);
    const correction = input.revisionDelivery.correction;
    if (correction) {
      ids.add(this.historySource(input.manuscriptId, correction.historyId).candidateId);
      for (const ref of [...correction.beforeRefs, ...correction.afterRefs]) include(ref.input);
    }
    if (input.revisionDelivery.tracked) include({ artifactId: input.artifactId, revisionId: input.revisionDelivery.tracked.baseRevisionId });
    // Adopted answers already depend on the exact opinion, draft and matrix.
    for (const entry of input.revisionDelivery.entries) include(entry.replies);
    for (const ref of input.attachments) if (ref.kind !== "run_candidate") include(ref);
    const word = input.revisionDelivery.wordReplies;
    if (word?.sourceCandidateId) ids.add(word.sourceCandidateId);
    if (word?.indexCandidateId) ids.add(word.indexCandidateId);
    for (const discussion of word?.threads ?? []) {
      if (discussion.sourceCandidateId) ids.add(discussion.sourceCandidateId);
      if (discussion.indexCandidateId) ids.add(discussion.indexCandidateId);
    }
    return [...ids];
  }
  private async append(manuscriptId: string, event: Event, sources: string[], guard?: () => void) {
    const text = JSON.stringify({ schemaVersion: "1.0.0", projectId: this.projectId, manuscriptId, ...event });
    const names = { draft: "返修交付草稿.json", history: "返修交付历史.json", location: "返修交付位置.json" };
    await this.materials.intake({ requestId: prefix(manuscriptId) + event.kind + ":" + kernelBytesHash(text),
      mode: "text", name: names[event.kind], text, derivedFromCandidateIds: sources },
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, guard);
  }
  workspace(input: unknown): RevisionDeliveryWorkspace {
    const row = kernelRecord(input, ["manuscriptId"]), manuscriptId = row.manuscriptId;
    agentId(manuscriptId);
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const saved = this.events(manuscriptId), issues = [...saved.issues];
      const versions: RevisionDeliveryWorkspace["versions"] = [], items: RevisionDeliveryWorkspace["items"] = [];
      const artifacts = this.materials.registeredArtifacts().filter(row => row.kind === "manuscript" && !row.tombstone &&
        row.revisions.some(rev => rev.managedMaterial?.manuscript?.manuscriptId === manuscriptId));
      for (const artifact of artifacts) for (const revision of artifact.revisions) {
        const marker = revision.managedMaterial?.manuscript;
        if (marker?.manuscriptId !== manuscriptId) continue;
        try {
          const { version, title, adoption } = this.manuscripts.deliveryVersion(manuscriptId, marker.draftId);
          if (adoption?.artifactId !== artifact.id || adoption.revisionId !== revision.id) agentFail("receipt_mismatch");
          versions.push({ manuscriptId, draftId: marker.draftId, artifactId: artifact.id, revisionId: revision.id, receiptId: adoption.receiptId,
            title, version, active: revision.id === artifact.activeRevisionId, revisionDigest: adoption.revisionDigest });
        } catch (error) { issues.push(reason(error) + " · " + revision.id); }
      }
      versions.sort((a, b) => b.version - a.version);
      const opinions = new KernelOpinions(this.db, this.projectId);
      let ordinal = 0;
      for (const view of opinions.listRounds(new Set(artifacts.map(row => row.id)))) {
        const ref = view.round.manuscript;
        if (!artifacts.some(artifact => artifact.id === ref.artifactId) || ref.structured && ref.structured.manuscriptId !== manuscriptId) continue;
        ordinal++;
        if ("unavailableReason" in view) { issues.push(view.unavailableReason + " · " + view.roundCandidateId); continue; }
        try { items.push(...opinions.deliveryDirectory(view, "意见轮次 " + String(ordinal))); }
        catch (error) { issues.push(reason(error) + " · " + view.roundCandidateId); }
      }
      const annotate = <T extends RevisionDeliveryHistory | RevisionDeliveryDraft>(record: T) => {
        const warnings = new Set(record.issues), selected = record.selection;
        const version = versions.find(v => v.revisionId === selected.revisionId && v.artifactId === selected.artifactId);
        if (!version) warnings.add("稿件版本当前不可用");
        else if (!version.active) warnings.add("稿件已有新版本");
        for (const entry of selected.revisionDelivery.entries) {
          const matching = items.filter(item => item.replies.some(reply => reply.revisionId === entry.replies.revisionId));
          if (!matching.length) warnings.add("正式答复当前不可用 · " + entry.replies.revisionId);
          for (const item of matching) {
            const exact = item.replies.find(reply => reply.revisionId === entry.replies.revisionId);
            if (!exact) continue;
            if (item.replies[0] !== exact) warnings.add("已有较新的正式答复 · " + item.summary);
            if (item.original !== exact.original || kernelHash(item.disposition) !== kernelHash(exact.disposition) ||
              exact.responses.some(reply => !item.draftResponses.some(row => row.responseId === reply.responseId && row.text === reply.text)))
              warnings.add("意见、作者处置或答复草稿已变化 · " + item.summary);
          }
        }
        return { ...record, issues: [...warnings] };
      };
      return { manuscriptId, versions, items, issues, drafts: [...saved.drafts.values()].map(annotate).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)),
        history: [...saved.history.values()].reverse().map(annotate) };
    });
  }
  async saveDraft(input: unknown): Promise<RevisionDeliveryDraft> {
    const row = kernelRecord(input, ["draftId", "expectedVersion", "selection"]);
    if (row.draftId !== undefined) { agentId(row.draftId); agentInt(row.expectedVersion); }
    else if (row.expectedVersion !== undefined) agentFail("invalid_record");
    const draftId = row.draftId ?? "rdd_" + randomUUID(), expected = row.expectedVersion;
    const selected = selection(row.selection, true), { manuscriptId, revisionDelivery } = selected;
    const check = () => {
      const saved = this.events(manuscriptId);
      if (saved.drafts.get(draftId)?.version !== expected ||
        (revisionDelivery.baseHistoryId && !saved.history.has(revisionDelivery.baseHistoryId))) agentFail("stale_revision");
    };
    const { draft, sources } = withMaterialVerificationScope(this.db, this.projectId, () => {
      check();
      const { revisionDelivery: options, ...base } = selected;
      if (options.entries.length) this.handoff.preview(selected);
      else {
        if (options.wordReplies || options.figureGroupObservations) agentFail("relation_mismatch");
        this.handoff.preview(base);
      }
      const draft: RevisionDeliveryDraft = { draftId, version: typeof expected === "number" ? expected + 1 : 1,
        updatedAt: new Date().toISOString(), selection: selected, issues: [] };
      return { draft, sources: this.dependencies(selected) };
    });
    await this.append(manuscriptId, { kind: "draft", value: draft }, sources, check);
    return draft;
  }
  wordOrigins({ manuscript, sent, deliveryIndexDigest }: {
    manuscript: Pick<RevisionDeliverySelection, "manuscriptId" | "revisionId" | "artifactId" | "draftId">;
    sent: { digest: string }; deliveryIndexDigest?: string;
  }) {
    if (!deliveryIndexDigest) return [];
    const { history } = this.events(manuscript.manuscriptId);
    return [...history.values()].filter(row => row.selection.artifactId === manuscript.artifactId &&
      row.selection.revisionId === manuscript.revisionId && row.selection.draftId === manuscript.draftId &&
      row.files.some(file => file.path === "返修来源与版本索引.json" && file.digest === deliveryIndexDigest) &&
      row.files.some(file => file.path.endsWith(".docx") && file.digest === sent.digest))
      .map(row => ({ historyId: row.historyId, name: row.selection.revisionDelivery.document.name, createdAt: row.createdAt }));
  }
  linkedHistory(manuscriptId: string) {
    const { history, issues, drafts } = this.events(manuscriptId);
    return { history: [...history.values()].reverse(), drafts:[...drafts.values()].reverse(), issues };
  }
  history(input: unknown): RevisionDeliveryHistory {
    const row = kernelRecord(input, ["manuscriptId", "historyId"]);
    agentId(row.manuscriptId); agentId(row.historyId);
    return this.events(row.manuscriptId).history.get(row.historyId) ?? agentFail("relation_mismatch");
  }
  historySource(manuscriptId: string, historyId: string) {
    const events = this.events(manuscriptId);
    const history = events.history.get(historyId), candidateId = events.candidates.get(historyId);
    if (!history || !candidateId) agentFail("relation_mismatch");
    return { history, candidateId };
  }
  previewHistory(input: unknown): RevisionDeliveryHistory {
    const row = kernelRecord(input, ["selection", "index", "manuscriptIndex", "archivePath", "archiveDigest", "archiveBytes", "files", "source", "historyId", "trackedInputs"]);
    const source = row.source;
    if (source !== "export" && source !== "import") agentFail("invalid_record");
    const metadata = archive(row), files = manifest(row.files);
    return withMaterialVerificationScope(this.db, this.projectId, () => {
      const verified = verifyDeliveryHistory(this.handoff, row.index, row.manuscriptIndex, files, row.selection, row.trackedInputs);
      const historyId = "rdh_" + kernelHash({ projectId: this.projectId, archiveDigest: metadata.archiveDigest }).slice(0, 32);
      if (row.historyId !== undefined && row.historyId !== historyId) agentFail("relation_mismatch");
      return { historyId, ...metadata, source, files, createdAt: new Date().toISOString(), ...verified };
    });
  }
  async recordHistory(input: unknown): Promise<RevisionDeliveryHistory> {
    const value = this.previewHistory(input), { manuscriptId } = value.selection;
    const prior = this.events(manuscriptId).history.get(value.historyId);
    if (prior) {
      if (prior.archiveBytes !== value.archiveBytes || kernelHash(prior.files) !== kernelHash(value.files)) agentFail("source_changed");
      return prior.wordReadyItemIds ? prior : { ...prior, wordReadyItemIds: value.wordReadyItemIds };
    }
    const sources = withMaterialVerificationScope(this.db, this.projectId, () => this.dependencies(value.selection));
    await this.append(manuscriptId, { kind: "history", value }, sources, () => {
      if (this.events(manuscriptId).history.has(value.historyId)) agentFail("stale_revision");
    });
    return value;
  }
  async relocateHistory(input: unknown): Promise<RevisionDeliveryHistory> {
    const row = kernelRecord(input, ["manuscriptId", "historyId", "archivePath", "archiveDigest", "archiveBytes"]);
    const { manuscriptId, historyId } = row;
    agentId(manuscriptId); agentId(historyId);
    const saved = this.events(manuscriptId), found = saved.history.get(historyId), location = archive(row);
    if (location.archiveBytes !== found?.archiveBytes || location.archiveDigest !== found.archiveDigest) agentFail("source_changed");
    if (found.archivePath === location.archivePath) return found;
    const id = saved.candidates.get(historyId) ?? agentFail("corrupt_state");
    await this.append(manuscriptId, { kind: "location", value: { historyId, ...location, eventId: randomUUID() } }, [id]);
    return { ...found, ...location };
  }
}
