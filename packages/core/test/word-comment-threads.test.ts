import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { addWordCommentReplies, inspectWordCommentConversations, inspectWordCommentThreads, transferWordCommentThreads } from "../src/word-comment-threads.js";

const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const w14 = "http://schemas.microsoft.com/office/word/2010/wordml";
const w15 = "http://schemas.microsoft.com/office/word/2012/wordml";
const cid = "http://schemas.microsoft.com/office/word/2016/wordml/cid";
const cex = "http://schemas.microsoft.com/office/word/2018/wordml/cex";

function sample(options: { duplicateId?: boolean; crossParagraph?: boolean; child?: boolean } = {}) {
  const comments = `<w:comment w:id="52" w:author="Reviewer"><w:p w14:paraId="12345678"><w:r><w:t>Why only?</w:t></w:r></w:p></w:comment>`;
  const entries = {
    "word/document.xml": `<w:document xmlns:w="${word}"><w:body><w:p><w:commentRangeStart w:id="52"/><w:r><w:t>only four</w:t></w:r>${options.crossParagraph ? "</w:p><w:p>" : ""}<w:commentRangeEnd w:id="52"/><w:r><w:commentReference w:id="52"/></w:r></w:p></w:body></w:document>`,
    "word/comments.xml": `<w:comments xmlns:w="${word}" xmlns:w14="${w14}">${comments}${options.duplicateId ? comments : ""}</w:comments>`,
    "word/commentsExtended.xml": `<w15:commentsEx xmlns:w15="${w15}"><w15:commentEx w15:paraId="12345678" ${options.child ? 'w15:paraIdParent="87654321"' : ""} w15:done="1"/></w15:commentsEx>`,
    "word/commentsIds.xml": `<w16cid:commentsIds xmlns:w16cid="${cid}"><w16cid:commentId w16cid:paraId="12345678" w16cid:durableId="ABCDEF01"/></w16cid:commentsIds>`,
    "word/commentsExtensible.xml": `<w16cex:commentsExtensible xmlns:w16cex="${cex}"><w16cex:commentExtensible w16cex:durableId="ABCDEF01" w16cex:dateUtc="2026-01-01T00:00:00Z"/></w16cex:commentsExtensible>`,
    "word/_rels/document.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/><Relationship Id="r2" Type="http://schemas.microsoft.com/office/2011/relationships/commentsExtended" Target="commentsExtended.xml"/><Relationship Id="r3" Type="http://schemas.microsoft.com/office/2016/09/relationships/commentsIds" Target="commentsIds.xml"/><Relationship Id="r4" Type="http://schemas.microsoft.com/office/2018/08/relationships/commentsExtensible" Target="commentsExtensible.xml"/></Relationships>`,
  };
  return zipSync(Object.fromEntries(Object.entries(entries).map(([name, value]) => [name, strToU8(value)])));
}

describe("Word comment replies", () => {
  it("brings one conversation to the selected bookmark without altering the ordinary document's content", () => {
    const target = { parentCommentId: "52", quote: "only four", commentText: "Why only?" };
    const source = ["First answer", "Follow-up", "Second answer"].reduce((bytes, replyText) =>
      addWordCommentReplies(bytes, [{ ...target, replyText, author: replyText === "Follow-up" ? "Reviewer" : "Researcher" }]), sample());
    const [thread] = inspectWordCommentConversations(source);
    const entries = unzipSync(sample());
    for (const name of ["word/commentsExtended.xml", "word/commentsIds.xml", "word/commentsExtensible.xml"]) delete entries[name];
    entries["word/_rels/document.xml.rels"] = strToU8(strFromU8(entries["word/_rels/document.xml.rels"]!).replace(/<Relationship Id="r[234]"[^>]+\/>/g, ""));
    entries["[Content_Types].xml"] = strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
    entries["word/comments.xml"] = strToU8(`<w:comments xmlns:w="${word}"></w:comments>`);
    const bookmark = "sestina_n_test", text = "Use only four rows.";
    entries["word/document.xml"] = strToU8(`<w:document xmlns:w="${word}"><w:body><w:p><w:r><w:t>only four</w:t></w:r></w:p><w:p><w:bookmarkStart w:id="73" w:name="${bookmark}"/><w:r><w:t>Use only</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve"> four rows.</w:t></w:r><w:bookmarkEnd w:id="73"/></w:p></w:body></w:document>`);
    const output = transferWordCommentThreads(zipSync(entries), [{ bookmark, textDigest: createHash("sha256").update(text).digest("hex"),
      start: 4, end: 13, quote: target.quote, messages: [thread!.root, ...thread!.replies] }]);
    const [result] = inspectWordCommentConversations(output);
    expect(result).toMatchObject({ supported: true, quote: target.quote, anchor: { paragraph: 2, start: 4, end: 13 } });
    const facts = ({ paragraphId, durableId, text, author, externalState }: typeof thread.root) => ({ paragraphId, durableId, text, author, externalState });
    expect([result!.root, ...result!.replies].map(facts)).toEqual([thread!.root, ...thread!.replies].map(facts));
    const outputXml = strFromU8(unzipSync(output)["word/document.xml"]!);
    expect([...outputXml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(match => match[1]).join("")).toBe(`only four${text}`);
  });
  it("reads ordered sibling messages, their durable identities and the original range", () => {
    const target = { parentCommentId: "52", quote: "only four", commentText: "Why only?" };
    const sent = addWordCommentReplies(sample(), [{ ...target, replyText: "First answer", author: "Researcher" }]);
    const returned = addWordCommentReplies(sent, [{ ...target, replyText: "Follow-up", author: "Reviewer" }]);
    const entries = unzipSync(returned);
    for (const name of ["word/document.xml", "word/comments.xml"])
      entries[name] = strToU8(strFromU8(entries[name]!).replaceAll('w:id="0"', 'w:id="83"'));
    const [before] = inspectWordCommentConversations(sent);
    const [after] = inspectWordCommentConversations(zipSync(entries));
    expect(after).toMatchObject({
      supported: true,
      anchor: { paragraph: 1, start: 0, end: 9 },
      root: { durableId: "ABCDEF01", author: "Reviewer", externalState: "resolved" },
      replies: [
        { commentId: "83", durableId: before!.replies[0]!.durableId, text: "First answer", author: "Researcher", supported: true },
        { text: "Follow-up", author: "Reviewer", supported: true },
      ],
    });
  });

  it("appends a third adopted reply after the fifth message without changing the prior conversation", () => {
    const target = { parentCommentId: "52", quote: "only four", commentText: "Why only?" };
    const earlier = ["First answer", "Earlier follow-up", "Second answer", "Current follow-up"];
    const returned = earlier.reduce((bytes, replyText, index) => addWordCommentReplies(bytes, [{ ...target, replyText,
      author: index % 2 ? "Reviewer" : "Researcher" }]), sample());
    const [before] = inspectWordCommentConversations(returned);
    const output = addWordCommentReplies(returned, [{ ...target, replyText: "Third answer", author: "Researcher" }]);
    const [after] = inspectWordCommentConversations(output);
    expect(after?.supported).toBe(true);
    expect(after?.root).toEqual(before?.root);
    expect(after?.replies.slice(0, 4)).toEqual(before?.replies);
    expect(after?.replies.map(message => message.text)).toEqual([...earlier, "Third answer"]);
    expect(after?.replies[4]).toMatchObject({ text: "Third answer", author: "Researcher", supported: true });
  });

  it("writes an attributed child to the selected comment and preserves the source body and thread state", () => {
    const input = sample();
    expect(inspectWordCommentThreads(input)).toEqual([{ parentCommentId: "52", quote: "only four", commentText: "Why only?", supported: true, reasons: [] }]);
    const target = { parentCommentId: "52", quote: "only four", commentText: "Why only?", replyText: "A & B < C", author: "Researcher" };
    const output = unzipSync(addWordCommentReplies(input, [target]));
    const original = unzipSync(input);
    const document = strFromU8(output["word/document.xml"]!);
    const originalDocument = strFromU8(original["word/document.xml"]!);
    expect(document).toContain('<w:commentRangeStart w:id="52"/>');
    expect(document).toContain('<w:t>only four</w:t>');
    expect(document).toContain('<w:commentReference w:id="52"/>');
    expect(document).not.toEqual(originalDocument);
    expect(document.match(/commentRangeStart/g)).toHaveLength(2);
    expect(document.match(/commentReference/g)).toHaveLength(2);
    const comments = strFromU8(output["word/comments.xml"]!);
    expect(comments).toContain('w:author="Researcher"');
    expect(comments).toContain("A &amp; B &lt; C");
    const extension = strFromU8(output["word/commentsExtended.xml"]!);
    expect(extension).toContain('w15:paraId="12345678"  w15:done="1"');
    expect(extension).toMatch(/w15:paraIdParent="12345678"/);
    const secondOutput = unzipSync(addWordCommentReplies(input, [target]));
    expect(strFromU8(secondOutput["word/comments.xml"]!).match(/A &amp; B &lt; C/g)).toHaveLength(1);
  });

  it.each([
    [{ duplicateId: true }, "comment_id_ambiguous"],
    [{ crossParagraph: true }, "comment_range_crosses_paragraph"],
    [{ child: true }, "comment_is_reply"],
  ])("rejects an ambiguous or unsupported parent %o", (options, reason) => {
    const rows = inspectWordCommentThreads(sample(options));
    expect(rows[0]?.supported).toBe(false);
    expect(rows[0]?.reasons).toContain(reason);
    expect(() => addWordCommentReplies(sample(options), [{ parentCommentId: "52", quote: "only four", commentText: "Why only?", replyText: "Reply", author: "Researcher" }])).toThrow();
  });

  it("refuses a changed preview target and invalid author", () => {
    const target = { parentCommentId: "52", quote: "other", commentText: "Why only?", replyText: "Reply", author: "Researcher" };
    expect(() => addWordCommentReplies(sample(), [target])).toThrow();
    expect(() => addWordCommentReplies(sample(), [{ ...target, quote: "only four", author: " " }])).toThrow();
  });

  it("rejects an overlapping child with identical text at different offsets", () => {
    const first = addWordCommentReplies(sample(), [{ parentCommentId: "52", quote: "only four", commentText: "Why only?", replyText: "Reply", author: "Researcher" }]);
    const childId = inspectWordCommentThreads(first).find(comment => comment.parentCommentId !== "52")!.parentCommentId;
    const entries = unzipSync(first);
    entries["word/document.xml"] = strToU8(`<w:document xmlns:w="${word}"><w:body><w:p>
      <w:commentRangeStart w:id="52"/><w:r><w:t>a</w:t></w:r>
      <w:commentRangeStart w:id="${childId}"/><w:r><w:t>aa</w:t></w:r>
      <w:commentRangeEnd w:id="52"/><w:r><w:commentReference w:id="52"/></w:r><w:r><w:t>a</w:t></w:r>
      <w:commentRangeEnd w:id="${childId}"/><w:r><w:commentReference w:id="${childId}"/></w:r>
      </w:p></w:body></w:document>`);
    expect(inspectWordCommentThreads(zipSync(entries))[0]).toMatchObject({ quote: "aaa", supported: false });
  });
});
