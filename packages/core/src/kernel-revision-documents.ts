import { AlignmentType, Document, Footer, HeadingLevel, Packer, PageNumber, Paragraph, TextRun } from "docx";
import { agentFail } from "@sestina/research";
import type { StorageDatabase } from "@sestina/storage";

interface Identity { artifactId: string; revisionId: string; receiptId: string }
interface Observation { itemId: string; responseId: string; group: { kind: string; group: string | null } }
interface ObservationSummary { runNumber: number; n: number; mean: number | null }
type DocumentObservation = Observation & { before: ObservationSummary; after: ObservationSummary };

/** The comparison reader has already checked the included rows and their means against the frozen statistics.
 * Use the same project run ordering as the analysis comparison view. Table versions are a different sequence. */
export function responseObservation(db: StorageDatabase, projectId: string, details: (Observation & {
  old: { runId: string }; next: { runId: string }; beforeEffectiveRows: number; afterEffectiveRows: number;
  beforeSum: number; afterSum: number }) | undefined): DocumentObservation | undefined {
  if (!details) return undefined;
  const summarize = (runId: string, n: number, sum: number) => {
    const order = db.get<{ n: number }>("SELECT count(*) AS n FROM research_agent_runs WHERE project_id=? AND rowid <= (SELECT rowid FROM research_agent_runs WHERE project_id=? AND run_id=?)",
      projectId, projectId, runId);
    if (!order?.n || !Number.isSafeInteger(n) || n < 0 || !Number.isFinite(sum)) agentFail("result_unproven");
    return { runNumber: order.n, n, mean: n ? sum / n : null };
  };
  return { itemId: details.itemId, responseId: details.responseId, group: details.group,
    before: summarize(details.old.runId, details.beforeEffectiveRows, details.beforeSum),
    after: summarize(details.next.runId, details.afterEffectiveRows, details.afterSum) };
}

function observationText(observation: DocumentObservation) {
  const value = observation.group.group;
  const label = observation.group.kind === "overall" ? "总体" : value === null ? "分组缺失的观测" : value.endsWith("组") ? value : value + "组";
  return [observation.before, observation.after].map(({ runNumber, n, mean }) =>
    `第 ${runNumber} 次运行中，${label}有效 n = ${n}` + (mean === null ? "，无可计算的均值。" : `，均值为 ${mean}。`)).join("");
}

function attachmentDescription(path: string) {
  if (path.startsWith("复现依据/")) return "复现报告及相关材料见「复现依据」目录。";
  if (path.endsWith("/statistics.json")) return "总体均值的两份统计结果见「总体统计依据」目录。";
  if (path.endsWith(".csv")) return "观测值及其计入情况见「" + path.slice(path.lastIndexOf("/") + 1) + "」。";
  return path;
}
export interface RevisionResponseDocument {
  manuscriptChanges?: { section: string; before: string; after: string; reason: string; evidence: string[] }[];
  options: { name: string; description: string; title: string; preface: string; groupBy: "none" | "round" | "source";
    includeLocation: boolean; includeEvidence: boolean; includeAttachments: boolean; includeHistory?: boolean; docx: boolean; pdf: boolean };
  manuscriptTitle?: string;
  manuscript: Identity & { manuscriptId: string; draftId: string };
  entries: {
    roundCandidateId: string; roundId: string; roundTitle?: string;
    replies: Identity; matrix: Identity; replyText: string;
    groupObservations?: DocumentObservation; overallObservations?: DocumentObservation;
    items: { itemId: string; source: string; summary: string; original?: string; previous?: string[]; isFollowUp?: boolean;
      originalItemId?: string; originalQuestion?: string;
      disposition: { kind: string; reason: string }; location: string;
      responses: { responseId: string; text: string; evidence: string[]; calibrationStatus: string }[] }[];
    attachments: string[];
  }[];
}

type ParagraphRole = "title" | "group" | "item" | "label" | "body" | "quote";
const dispositions: Record<string, string> = { pending: "待定", adopt: "采纳", partial: "部分采纳", explain: "说明",
  disagree: "不采纳", defer: "暂缓", clarify: "澄清", not_applicable: "不适用" };

/** Only author-facing fields enter the response document. Keep raw matrix/reply exports and private notes in the project. */
export function revisionResponseParagraphs(document: RevisionResponseDocument) {
  return responseParagraphs(document, false);
}

function responseParagraphs(document: RevisionResponseDocument, legacy: boolean) {
  const { entries, options } = document;
  const result: { role: ParagraphRole; text: string }[] = [];
  const add = (role: ParagraphRole, text: string) => {
    if (!text.isWellFormed() || /[^\t\r\n\u0020-\ufffd\u{10000}-\u{10ffff}]/u.test(text)) agentFail("invalid_record");
    for (const line of text.split(/\r\n?|\n/)) if (line.trim()) result.push({ role, text: line });
  };
  add("title", options.title.trim() || "逐条回复");
  if (!legacy && document.manuscriptTitle?.trim()) add("body", "稿件　" + document.manuscriptTitle.trim());
  add("body", options.preface);
  type Entry = typeof entries[number];
  interface Row { entry: Entry; item: Entry["items"][number] }
  const groups = new Map<string, { title: string; rows: Row[] }>();
  for (const entry of entries) for (const item of entry.items) {
    const source = item.source.trim().replace(/ · (?:Word 批注|Word 追问|意见材料)$/u, "");
    const key = options.groupBy === "round" ? entry.roundCandidateId : options.groupBy === "source" ? source : "";
    const roundTitle = entry.roundTitle?.trim() ?? "";
    const title = options.groupBy === "round" ? roundTitle || `意见轮次 ${groups.size + 1}`
      : options.groupBy === "source" ? key || "未注明来源" : "";
    const group = groups.get(key) ?? { title, rows: [] };
    group.rows.push({ entry, item });
    groups.set(key, group);
  }
  let ordinal = 0;
  const numbered = new Map<string, number>();
  const positions = new Map([...groups.values()].flatMap(group => group.rows).map(({ entry, item }, index) =>
    [entry.roundCandidateId + "\0" + item.itemId, index + 1]));
  for (const group of groups.values()) {
    if (group.title) add("group", group.title);
    for (const { item, entry } of group.rows) {
      const prior = item.previous?.filter(Boolean) ?? [];
      const key = entry.roundCandidateId + "\0" + item.itemId;
      const previous = numbered.get(key);
      const followUp = item.isFollowUp === true || prior.length > 0;
      const title = followUp ? "追问 " : "意见 ";
      const suffix = item.summary && item.summary !== item.original && item.summary.length < 70 ? "　" + item.summary : "";
      add("item", `${title}${++ordinal}${suffix}`);
      if (previous) add("body", `同一事项的上一份答复见第 ${previous} 条。`);
      numbered.set(key, ordinal);
      if (options.groupBy !== "source" && item.source.trim()) add("body", "来源　" + item.source);
      if ((legacy || options.includeHistory) && prior.length) {
        add("label", "前次讨论");
        for (const text of prior) add("quote", text);
      } else if (!legacy && followUp) {
        const position = item.originalItemId && positions.get(entry.roundCandidateId + "\0" + item.originalItemId);
        if (position) add("body", `续问意见 ${position}`);
        else if (item.originalQuestion) {
          add("label", "原问题");
          add("quote", item.originalQuestion);
        }
      }
      add("label", followUp ? "追问原文" : "意见原文");
      add("quote", (item.original ?? "") || item.summary);
      for (const [index, response] of item.responses.entries()) {
        add("label", item.responses.length > 1 ? `正式答复 ${index + 1}` : "正式答复");
        add("body", response.text);
        const observations = [entry.groupObservations, entry.overallObservations].flatMap(detail =>
          detail?.itemId === item.itemId && detail.responseId === response.responseId ? [observationText(detail)] : []);
        const evidence = new Set([...observations, ...response.evidence]);
        if (options.includeEvidence && evidence.size) {
          add("label", "研究依据");
          if (!legacy && observations.length) add("body", "按观测明细中实际计入均值的记录复算，得到以下结果。");
          for (const line of evidence) add("body", line);
        }
      }
      const disposition = dispositions[item.disposition.kind];
      if (disposition || item.disposition.reason) {
        add("label", disposition ? "作者处理意见　" + disposition : "作者处理意见");
        add("body", item.disposition.reason);
      }
      if (options.includeLocation && item.location.trim()) {
        add("label", "稿件位置与说明");
        add("body", item.location);
      }
      if (options.includeAttachments && entry.attachments.length) {
        add("label", "本份答复所附材料");
        for (const description of new Set(entry.attachments.map(attachmentDescription))) add("body", description);
      }
    }
  }
  if (!ordinal) agentFail("invalid_record");
  if (document.manuscriptChanges?.length) {
    add("group", "已采纳的稿件修改");
    for (const [position, change] of document.manuscriptChanges.entries()) {
      add("item", `修改 ${position + 1}\u3000${change.section}`);
      if (change.before) { add("label", "原文"); add("quote", change.before); }
      if (change.after) { add("label", "现文"); add("body", change.after); }
      if (change.reason) { add("label", "修改理由"); add("body", change.reason); }
      if (change.evidence.length) {
        add("label", "作者选用的研究依据");
        for (const text of change.evidence) add("body", text);
      }
    }
  }
  return result;
}

export function renderRevisionMarkdown(document: RevisionResponseDocument): string {
  return responseMarkdown(document, false);
}

/** Used only to verify the byte-for-byte Markdown digest of pre-option 2.0 archives. */
export function renderLegacyRevisionMarkdown(document: RevisionResponseDocument): string {
  return responseMarkdown(document, true);
}

function responseMarkdown(document: RevisionResponseDocument, legacy: boolean): string {
  const grouped = document.options.groupBy !== "none";
  return responseParagraphs(document, legacy).map(({ role, text }) => {
    const literal = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
      .replace(/[\\*_[\]~\x60]/g, "\\$&").replace(/^(\s*)([#>+-]|\d+\.)(?=\s)/, "$1\\$2");
    if (role === "title") return "# " + literal;
    if (role === "group") return "## " + literal;
    if (role === "item") return (grouped ? "### " : "## ") + literal;
    if (role === "label") return "**" + literal + "**";
    if (role === "quote") return "> " + literal;
    return literal;
  }).join("\n\n") + "\n";
}

export async function createRevisionDocx(document: RevisionResponseDocument): Promise<Uint8Array> {
  const font = { ascii: "Times New Roman", hAnsi: "Times New Roman", eastAsia: "SimSun", cs: "Times New Roman" };
  const paragraphs = revisionResponseParagraphs(document).map(({ role, text }, index) => {
    const title = role === "title", group = role === "group", item = role === "item", label = role === "label";
    const subtitle = index === 1 && !!document.manuscriptTitle?.trim();
    const heading = title ? HeadingLevel.TITLE : group || item && document.options.groupBy === "none" ? HeadingLevel.HEADING_1
      : item ? HeadingLevel.HEADING_2 : undefined;
    const size = title ? 38 : group ? 30 : item ? 26 : 22;
    return new Paragraph({ ...(heading ? { heading } : {}),
      ...(title || subtitle ? { alignment: AlignmentType.CENTER } : {}),
      ...(role === "quote" ? { indent: { left: 360, right: 200 } } : {}),
      keepNext: !!heading || label || subtitle, keepLines: !!heading || label, widowControl: true,
      spacing: { before: group ? 360 : item ? 280 : label ? 130 : 0, after: subtitle ? 280 : title ? 150 : label ? 60 : 105, line: 350 },
      children: [new TextRun({ text, font, size, color: "000000", bold: !!heading || label })] });
  });
  const footer = new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER,
    children: [new TextRun({ font, size: 18, children: [PageNumber.CURRENT] })] })] });
  return Packer.toBuffer(new Document({ creator: "", lastModifiedBy: "", title: document.options.title,
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 },
      margin: { top: 1250, right: 1360, bottom: 1250, left: 1360, header: 640, footer: 640 } } },
      children: paragraphs, footers: { default: footer } }] }));
}
