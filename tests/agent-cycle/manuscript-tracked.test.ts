import { describe, expect, it } from "vitest";
import { unzipSync, zipSync } from "../../packages/core/node_modules/fflate/esm/index.mjs";
import type { ManuscriptDocument } from "@sestina/research";
import { createManuscriptDocx, createManuscriptDocxReflowManifest, createManuscriptExportProjection } from "../../packages/core/src/manuscript-document-export.js";
import { createTrackedManuscriptDocx, inspectManuscriptWordReturn, parseTrackedManuscriptIndex } from "../../packages/core/src/manuscript-tracked.js";
import { inspectWordCommentConversations, transferWordCommentThreads } from "../../packages/core/src/word-comment-threads.js";

const first = "第 2 版只包括记录甲。相同标识另有记载。第 2 版只包括记录甲。";
const last = "第 2 版只包括记录甲。相同标识也有记载。第 3 版只包括记录乙和丙。";
const linked = "[[sestina:table:statistics]]列示基线样本。";
const split = "\n\n";
const author = "合成作者<&>";
function required<T>(value: T | undefined): T {
  if (value === undefined) throw Error("missing_word_fixture");
  return value;
}
function prose(id: string, text: string) { return { id, text, kind: "prose" }; }
function make(text: string, version: number, others = [prose("methods", "以记录为单位。")], cells = "10") {
  const identity = { manuscriptId: "manuscript", draftId: `draft${version}`, revisionId: `rev${version}`, projectId: "project",
    artifactId: "artifact", receiptId: `receipt${version}`, revisionDigest: String(version).repeat(64), title: "Study", language: "zh-CN", version };
  const blocks = [...others, { id: "statistics", text: "| A | B |\n| --- | --- |\n| C | " + cells + " |", kind: "table" },
    prose("results", text)].map(block => ({ ...block, basis: "author_claim", sourceRefs: [], citations: [], resultRefs: [], resultSources: [],
      bindings: [], bindingStatus: "unverified", updateStatus: "current" }));
  const document = { format: "sestina-manuscript-draft", schemaVersion: "1.0.0", ...identity, parentDraftId: null, previousDraftId: null,
    selection: { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] },
    sections: [{ id: "section", kind: "results", title: "Results", blocks }], references: [], terminology: [] } as ManuscriptDocument;
  return createManuscriptExportProjection(document, identity, new Map());
}
const xml = (bytes: Uint8Array) => Buffer.from(required(unzipSync(bytes)["word/document.xml"])).toString("utf8");
function edit(bytes: Uint8Array, change: (value: string) => string) {
  const archive = unzipSync(bytes);
  archive["word/document.xml"] = Buffer.from(change(xml(bytes)));
  return zipSync(archive);
}
function resolve(bytes: Uint8Array, accept: boolean) {
  return edit(bytes, value => value
    .replace(/<w:del\b[^>]*>([\s\S]*?)<\/w:del>/g, accept ? "" : "$1")
    .replace(/<w:ins\b[^>]*>([\s\S]*?)<\/w:ins>/g, accept ? "$1" : "")
    .replaceAll("w:delText", "w:t"));
}
async function fixture() {
  const baseline = make(linked + split + first, 1), target = make(linked + split + last, 2);
  const ordinaryDocx = await createManuscriptDocx(target);
  const source = { blockId: "results", itemIds: ["item"], replyRevisionIds: ["reply"], evidenceIds: ["fact"], decisionIds: ["decision"] };
  const generated = createTrackedManuscriptDocx({ baseline, target, author, ordinaryDocx, sources: [source] });
  const read = (returnedDocx: Uint8Array) => inspectManuscriptWordReturn({ target, sentDocx: generated.tracked, tracked: generated.index, returnedDocx });
  return { ...generated, baseline, target, ordinaryDocx, read, source };
}

describe("native manuscript revision delivery", () => {
  it("tracks an inserted methods note beside unchanged formatted preparation details", async () => {
    const prefix = '数值按 strict_decimal 转换。缺失记录 {"读数":["NA"]}。重复处理 keep_all。';
    const note = "有效观测数为纳入均值的记录条数。";
    const statistics = "统计包括计数、总和、均值。";
    const baseline = make(first, 1, [prose("methods", [prefix, statistics, "来源数据：数据表。"].join(split))]);
    const target = make(first, 2, [prose("methods", [prefix, note, statistics, "来源数据：数据表。"].join(split))]);
    const ordinaryDocx = await createManuscriptDocx(target);
    const generated = createTrackedManuscriptDocx({ baseline, target, author, ordinaryDocx });
    expect(generated.index.unsupported.filter(issue => issue.blockId === "methods")).toEqual([]);
    expect(generated.index.changes.filter(change => change.blockId === "methods"))
      .toMatchObject([{ kind: "paragraph_added", before: "", after: note }]);
    expect(xml(resolve(generated.tracked, false))).not.toContain(note);
    expect(xml(resolve(generated.tracked, true))).toContain(note);
  });
  it("keeps a new root distinct from a follow-up, using the visible selection of the revised paragraph", async () => {
    const text = "甲组包含两条。乙组记录有两条。", target = make(text, 2, [prose("duplicate", text)]);
    const ordinary = await createManuscriptDocx(target);
    const anchor = required(createManuscriptDocxReflowManifest(target).anchors.find(row => row.blockId === "results" && row.role === "author"));
    const message = (n: number) => ({ text: required(["原问题", "原回复", "追问", "新问题"][n]), author: "作者", date: "2026-01-01T00:00:00Z",
      commentId: String(n), paragraphId: String(10000000 + n), durableId: String(20000000 + n), supported: true, externalState: "open" as const });
    const location = (quote: string) => ({ ...anchor, start: text.indexOf(quote), end: text.indexOf(quote) + quote.length, quote });
    const historical = { ...location("乙组记录"), messages: [message(0), message(1)] };
    const sentDocx = transferWordCommentThreads(ordinary, [historical]);
    const returned = transferWordCommentThreads(ordinary, [
      { ...location("甲组包含"), messages: [message(3)] }, { ...historical, messages: [...historical.messages, message(2)] },
    ]);
    const returnedDocx = edit(returned, value => value.replace(">甲组包含<", ">甲组</w:t></w:r>" +
      '<w:del w:id="201" w:author="乙"><w:r><w:delText>包含</w:delText></w:r></w:del>' +
      '<w:ins w:id="202" w:author="乙"><w:r><w:t>有</w:t></w:r></w:ins><w:r><w:t><')
      .replace(">乙组记录<", ">乙组观测<"));
    const result = inspectManuscriptWordReturn({ target, sentDocx, returnedDocx });
    const fresh = result.comments.filter(row => row.status === "new");
    expect(fresh).toMatchObject([
      { text: "新问题", kind: "root", paragraphId: "10000003", durableId: "20000003", rootDurableId: "20000003", quote: "甲组有",
        anchor: { blockId: "results", bookmark: anchor.bookmark, start: 0, end: 3, hasRevisions: true, sentText: text, visibleText: "甲组有两条。乙组观测有两条。" } },
      { text: "追问", kind: "reply", paragraphId: "10000002", durableId: "20000002", rootDurableId: "20000000", quote: "乙组观测" },
    ]);
    expect(result.comments.filter(row => row.status === "selection_changed").map(row => row.text)).toEqual(["原问题", "原回复"]);
    const ambiguous = edit(returnedDocx, value => value.replace(anchor.bookmark, "sestina_n_" + "0".repeat(30)));
    const unknown = inspectManuscriptWordReturn({ target, sentDocx, returnedDocx: ambiguous }).comments.find(row => row.text === "新问题");
    expect(unknown?.status).toBe("unknown");
    expect(unknown?.anchor).toBeUndefined();
  });

  it("writes independent native edits with inspectable provenance, and derives pending, target and original states from content", async () => {
    const { clean, tracked, index, baseline, target, ordinaryDocx, read, source } = await fixture();
    expect(clean).toEqual(ordinaryDocx);
    expect(xml(clean)).not.toMatch(/<w:(ins|del)\b/);
    expect(xml(tracked)).toContain("<w:delText");
    const settings = Buffer.from(required(unzipSync(tracked)["word/settings.xml"])).toString("utf8");
    expect(settings).toContain('<w:trackRevisions w:val="true"');
    expect(settings).toContain('<w:revisionView w:markup="1"');
    expect(xml(tracked)).toContain('w:author="合成作者&lt;&amp;&gt;"');
    expect(xml(tracked)).toContain("<w:hyperlink");
    expect(index.baseline).toEqual(baseline.identity);
    expect(index.target).toEqual(target.identity);
    expect(index.changes).toHaveLength(3);
    expect(index.changes.every(row => row.blockId === "results" && row.wordIds.length && row.before === first.slice(row.start, row.end))).toBe(true);
    expect(index.changes[0]?.source).toEqual(source);
    expect(new Set(index.changes.flatMap(row => row.wordIds)).size).toBe(index.changes.flatMap(row => row.wordIds).length);
    expect(parseTrackedManuscriptIndex(JSON.parse(JSON.stringify(index)))).toEqual(index);
    for (const [bytes, expected, body] of [[tracked, "pending", last], [resolve(tracked, true), "target", last], [resolve(tracked, false), "baseline", first]] as const) {
      const result = read(bytes);
      expect(result.blocks.find(row => row.blockId === "results")).toMatchObject({ text: linked + split + body, status: "verified" });
      expect(result.changes.map(row => row.status)).toEqual(index.changes.map(() => expected));
    }
  });

  it("does not treat untrusted ids and unrelated edits as proof of an action", async () => {
    const { tracked, read, index, target, baseline, ordinaryDocx } = await fixture();
    const mixed = edit(tracked, value => value.replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/, "")
      .replace(/<w:ins\b[^>]*>([\s\S]*?)<\/w:ins>/, "$1")
      .replaceAll("以记录为单位。", "观察单位为记录。").replaceAll('w:id="10001"', 'w:id="99999"'));
    const result = read(mixed);
    expect(result.changes.map(change => change.status)).toEqual(expect.arrayContaining(["target", "pending", "additional"]));
    const other = edit(resolve(tracked, true), value => value.replace(">乙和丙<", ">站点Ｃ<"));
    expect(read(other).changes.some(change => change.status === "rewritten")).toBe(true);
    expect(() => read(ordinaryDocx)).toThrow();
    expect(() => parseTrackedManuscriptIndex({ ...index, changes: [...index.changes, index.changes[0]] })).toThrow();
    expect(() => parseTrackedManuscriptIndex({ ...index, schemaVersion: "9.0.0" })).toThrow();
    expect(() => createTrackedManuscriptDocx({ target, ordinaryDocx, author,
      baseline: { ...baseline, identity: { ...baseline.identity, manuscriptId: "another" } } })).toThrow();
  });

  it("retains five messages on a new selection in the discussion and tracked edition", async () => {
    const baseline = make(first, 1), target = make(last, 2);
    const ordinaryDocx = await createManuscriptDocx(target);
    const anchor = required(createManuscriptDocxReflowManifest(target).anchors.find(row => row.blockId === "results" && row.role === "author"));
    const quote = "第 3 版只包括记录乙和丙", start = last.indexOf(quote);
    const messages = ["为何", "说明", "补充", "追问", "答复"].map((text, i) => ({ text, author: `研究者${i}`, date: "2026-01-01T00:00:00Z",
      commentId: String(i), paragraphId: String(10000000 + i), durableId: String(20000000 + i), supported: true, externalState: "open" as const }));
    const discussionDocx = transferWordCommentThreads(ordinaryDocx, [{ ...anchor, start, end: start + quote.length, quote, messages }]);
    const edition = createTrackedManuscriptDocx({ baseline, target, ordinaryDocx, author, discussionDocx });
    expect(edition.trackedDiscussion).toBeDefined();
    const combined = required(edition.trackedDiscussion);
    expect(xml(combined)).toContain("<w:ins ");
    expect(xml(edition.tracked)).not.toContain("<w:commentRangeStart");
    expect(inspectWordCommentConversations(resolve(combined, true))[0]).toMatchObject({ quote, supported: true });
    const result = inspectManuscriptWordReturn({ target, sentDocx: combined, returnedDocx: combined, tracked: edition.index });
    expect(result.comments.map(row => row.text)).toEqual(messages.map(message => message.text));
    expect(result.comments.every(row => row.status === "historical")).toBe(true);
    const returned = edit(discussionDocx, value => value.replace(quote, quote.replace("丙", "丁")));
    const changed = inspectManuscriptWordReturn({ target, sentDocx: discussionDocx, returnedDocx: returned });
    expect(changed.comments).toHaveLength(5);
    expect(changed.comments.map(row => row.text)).toEqual(messages.map(message => message.text));
    for (const item of changed.comments)
      expect(item).toMatchObject({ status: "selection_changed", priorQuote: quote, quote: quote.replace("丙", "丁") });
    expect(() => inspectManuscriptWordReturn({ target, sentDocx: combined, returnedDocx: edition.tracked, tracked: edition.index })).toThrow();
    const duplicateEnd = edit(discussionDocx, value => value.replace(/<w:commentRangeEnd\b[^>]*\/>/, "$&$&"));
    expect(() => createTrackedManuscriptDocx({ baseline, target, ordinaryDocx, author, discussionDocx: duplicateEnd })).toThrow();
    const altered = edit(discussionDocx, value => value.replace(/<w:commentRangeEnd\b[^>]*\/>/, '$&<w:commentRangeEnd w:id="999999"/>'));
    expect(() => createTrackedManuscriptDocx({ baseline, target, ordinaryDocx, author, discussionDocx: altered })).toThrow();
  });

  it("preserves precise Chinese changes through mixed processing, including a pure insertion and a pure deletion", async () => {
    const baseline = make("甲组只纳入新记录。第 1 次与第 2 次比较。旧版另有一条。", 1);
    const target = make("甲组纳入新记录。第 1 次与第 3 次比较。旧版另有一条有效记录。", 2);
    const ordinaryDocx = await createManuscriptDocx(target);
    const { tracked, index } = createTrackedManuscriptDocx({ baseline, target, author, ordinaryDocx });
    expect(index.changes.map(row => [row.before, row.after])).toEqual([["只", ""], ["2", "3"], ["", "有效记录"]]);
    const same = createTrackedManuscriptDocx({ baseline, target, author, ordinaryDocx });
    expect(same.index).toEqual(index);
    const choices = ["target", "baseline", "pending"] as const;
    for (const mode of [0, 1, 2]) {
      const expected = index.changes.map((_, i) => choices[(i + mode) % choices.length]);
      const returnedDocx = edit(tracked, value => value.replace(/<w:(del|ins) w:id="(\d+)"[^>]*>([\s\S]*?)<\/w:\1>/g,
        (raw: string, kind: string, id: string, content: string) => {
          const choice = expected[index.changes.findIndex(row => row.wordIds.includes(Number(id)))];
          if (choice === "pending") return raw.replace(id, String(Number(id) + 45000));
          return (choice === "target") === (kind === "ins") ? content.replaceAll("w:delText", "w:t") : "";
        }));
      const actual = inspectManuscriptWordReturn({ target, sentDocx: tracked, returnedDocx, tracked: index });
      expect(actual.changes.map(row => row.status)).toEqual(expected);
    }
  });

  it("tracks ordinary paragraph addition and removal while reporting changed tables separately", async () => {
    const baseline = make(first, 1, [prose("deleted", "原稿正文。")]);
    const target = make(first, 2, [prose("added", "新增正文。")], "20");
    const result = createTrackedManuscriptDocx({ baseline, target, author, ordinaryDocx: await createManuscriptDocx(target) });
    expect(result.index.changes.map(row => row.kind)).toEqual(expect.arrayContaining(["paragraph_added", "paragraph_removed"]));
    expect(result.index.unsupported.some(item => item.blockId === "statistics")).toBe(true);
    expect(xml(result.tracked)).toMatch(/<w:pPr>[^]*?<w:rPr>[^]*?<w:del [^>]*\/>/);
    expect(xml(result.tracked)).toContain("原稿正文。");
    const accepted = edit(result.tracked, value => value.replace(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g, paragraph =>
      paragraph.includes("原稿正文。") ? "" : paragraph.replace(/<w:ins\b[^>]*\/>/g, "").replace(/<w:ins\b[^>]*>([\s\S]*?)<\/w:ins>/g, "$1")));
    const report = inspectManuscriptWordReturn({ target, sentDocx: result.tracked, tracked: result.index, returnedDocx: accepted });
    expect(report.changes.map(change => change.status)).toEqual(["target", "target"]);
    const rejected = edit(result.tracked, value => value.replace(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g, paragraph =>
      paragraph.includes("新增正文。") && paragraph.includes("<w:ins") ? "" :
        paragraph.replace(/<w:del\b[^>]*\/>/g, "").replace(/<w:del\b[^>]*>([\s\S]*?)<\/w:del>/g, "$1").replaceAll("w:delText", "w:t")));
    const restored = inspectManuscriptWordReturn({ target, sentDocx: result.tracked, tracked: result.index, returnedDocx: rejected });
    expect(restored.changes.map(change => change.status)).toEqual(["baseline", "baseline"]);
    expect(restored.blocks.find(block => block.blockId === "added")?.status).toBe("removed");
  });

  it("restores a cross reference when adjacent author text is edited, and flags a replaced hyperlink target", async () => {
    const target = make(linked + split + last, 2);
    const sentDocx = await createManuscriptDocx(target);
    const read = (returnedDocx: Uint8Array) => inspectManuscriptWordReturn({ target, sentDocx, returnedDocx });
    const revised = edit(sentDocx, value => value.replace("列示基线样本。", "列示本次样本。"));
    expect(read(revised).blocks.find(block => block.blockId === "results")).toMatchObject({ status: "verified",
      text: linked.replace("基线", "本次") + split + last });
    const changed = edit(revised, value => value.replace(/w:anchor="sestina_n_[^"]+"/, 'w:anchor="unknown"'));
    expect(read(changed).blocks.find(block => block.blockId === "results")?.status).toBe("unknown");
    const foreign = await createManuscriptDocx(make(first, 1));
    expect(() => read(foreign)).toThrow();
  });

  it("can carry a discussion beside a real object hyperlink without splitting the label", async () => {
    const target = make(linked + split + last, 2), ordinaryDocx = await createManuscriptDocx(target);
    const anchor = required(createManuscriptDocxReflowManifest(target).anchors.find(row => row.blockId === "results" && row.nodeId === "n0"));
    const messages = [{ text: "请核对样本", author: "研究者", date: "2026-01-01T00:00:00Z", commentId: "0",
      paragraphId: "10000000", durableId: "20000000", supported: true, externalState: "open" as const }];
    const where = { ...anchor, start: 3, end: 9, quote: "列示基线样本", messages };
    const discussion = transferWordCommentThreads(ordinaryDocx, [where]);
    expect(inspectWordCommentConversations(discussion)[0]).toMatchObject({ supported: true, quote: where.quote });
    expect(xml(discussion).match(/<w:hyperlink\b[^>]*>.*?<\/w:hyperlink>/g))
      .toEqual(xml(ordinaryDocx).match(/<w:hyperlink\b[^>]*>.*?<\/w:hyperlink>/g));
    expect(() => transferWordCommentThreads(ordinaryDocx, [{ ...where, start: 2, quote: "1列示基线样本" }])).toThrow();
  });

  it("shows a Word replacement as the authored passage, including its reported author and shared words", async () => {
    const target = make("甲组包含站点 C 的记录，按版本分组。", 2);
    const sentDocx = await createManuscriptDocx(target);
    const original = "甲组包含站点 C 的记录", proposal = "甲组仅包含站点 C 的两条记录";
    const returnedDocx = edit(sentDocx, value => value.replace(original,
      '</w:t></w:r><w:ins w:id="311" w:author="合作者乙"><w:r><w:t>' + proposal + '</w:t></w:r></w:ins>' +
      '<w:del w:id="312" w:author="合作者乙"><w:r><w:delText>' + original + '</w:delText></w:r></w:del><w:r><w:t>'));
    const result = inspectManuscriptWordReturn({ target, sentDocx, returnedDocx });
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]).toMatchObject({ status: "additional", before: original, returned: proposal, authors: ["合作者乙"] });
  });

  it("retains changed file attribution even when no revisions remain, without ascribing the individual decisions", async () => {
    const { tracked, read } = await fixture();
    const archive = unzipSync(resolve(tracked, true));
    archive["docProps/core.xml"] = Buffer.from('<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties">' +
      '<cp:lastModifiedBy>合成协作者</cp:lastModifiedBy></cp:coreProperties>');
    const result = read(zipSync(archive));
    expect(result.authors).toContain("合成协作者");
    expect(result.changes.every(change => change.status === "target" && change.authors.length === 0)).toBe(true);
  });

  it("honours a verified legacy generator manifest but refuses a future generator", async () => {
    const target = make(first, 1), sentDocx = await createManuscriptDocx(target);
    function edition(version: string) {
      const archive = unzipSync(sentDocx);
      const manifest = Buffer.from(required(archive["docProps/custom.xml"])).toString("utf8");
      archive["docProps/custom.xml"] = Buffer.from(manifest.replace('"generatorVersion":"1.0.2"', '"generatorVersion":"' + version + '"'));
      const bytes = zipSync(archive);
      return inspectManuscriptWordReturn({ target, sentDocx: bytes, returnedDocx: bytes });
    }
    expect(edition("1.0.1").blocks.find(block => block.blockId === "results")?.status).toBe("verified");
    expect(() => edition("9.0.0")).toThrow();
  });

  it("separately reports Markdown formatting-only changes even when visible words are identical", async () => {
    const baseline = make("小组共四条。", 1), target = make("小组共**四条**。", 2);
    const output = createTrackedManuscriptDocx({ baseline, target, author, ordinaryDocx: await createManuscriptDocx(target) });
    expect(output.index.changes).toHaveLength(0);
    expect(output.index.unsupported.some(row => row.blockId === "results" && row.reason.includes("格式"))).toBe(true);
  });

  it("writes a deletion immediately following a terminal link outside the hyperlink", async () => {
    const source = "见[[sestina:table:statistics]]";
    const baseline = make(source + "。", 1), target = make(source, 2);
    const output = createTrackedManuscriptDocx({ baseline, target, author, ordinaryDocx: await createManuscriptDocx(target) });
    expect(xml(output.tracked)).toContain("</w:hyperlink><w:del ");
    const result = inspectManuscriptWordReturn({ target, sentDocx: output.tracked, tracked: output.index, returnedDocx: resolve(output.tracked, false) });
    expect(result.blocks.find(row => row.blockId === "results")?.text).toBe(source + "。");
  });
});
