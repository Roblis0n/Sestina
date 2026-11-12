import { useEffect, useRef, useState } from "react";
import { researchRoomApi, ResearchRoomApiError } from "../../api/client.js";
import { desktop } from "../../api/desktop.js";
import { decodeLocalJson, requireLocalValue } from "../../api/kernel-dto.js";
import {
  decodeLiteratureRegister,
  decodeRegisterExportReply,
  decodeRegisterSources,
  type LiteratureRegisterDto,
  type RegisterEntryDto,
  type RegisterSourcesDto,
} from "../../api/literature-register-dto.js";
import { Button } from "../primitives/Button.js";
import { LiteraturePreparationSummary } from "./LiteraturePreparationSummary.js";

type Say = (zh: string, english: string) => string;
type Operation = Record<string, unknown> & { operation: string };

function Entry({ row, selected, onSelect, sources, say, disabled, preview }: {
  row: RegisterEntryDto; selected: boolean; onSelect: (checked: boolean) => void;
  sources: RegisterSourcesDto; say: Say; disabled: boolean; preview: (operation: Operation) => void;
}) {
  const [decision, setDecision] = useState("pending"), [scope, setScope] = useState("metadata"), [reason, setReason] = useState("");
  const [material, setMaterial] = useState(""), [part, setPart] = useState("abstract"), [providedCoverage, setProvidedCoverage] = useState(""), [linkReason, setLinkReason] = useState(""), [unlinkReason, setUnlinkReason] = useState("");
  const current = sources.materials.find((source) => `${source.artifactId}|${source.revisionId}` === material);
  const label = (value: string) => ({
    include: say("纳入", "Included"), exclude: say("排除", "Excluded"), pending: say("待定", "Pending"), withdraw: say("已撤回", "Withdrawn"),
    metadata: say("题名／元数据", "Title / metadata"), abstract: say("摘要", "Abstract"), full_text: say("正文", "Full text"), appendix: say("附录", "Appendix"), other: say("其他部分", "Other part"),
    current: say("有效", "Current"), stale: say("来源已变化，需复核", "Source changed; review needed"), unavailable: say("来源不可用", "Source unavailable"),
    unread: say("尚无阅读记录", "No reading recorded"), parsed: say("已解析", "Parsed"), partial: say("部分", "Partial"), complete: say("完整提供该部分", "This part supplied in full"), unknown: say("提供完整性未知", "Completeness unknown"), unparsed: say("解析失败或无可读文本", "Parsing failed or no readable text"), not_provided: say("尚未提供材料", "Material not supplied"), provided_unread: say("已提供，尚无阅读记录", "Supplied, no reading recorded"), needs_review: say("已提供，关联需复核", "Supplied; link needs review"), same_doi_distinct_record: say("同 DOI 不同记录", "Same DOI, different records"), citekey_conflict: say("引用键冲突", "Citation key conflict"), same_title: say("题名相同", "Same title"),
  })[value] ?? value;
  return <article className="kernel-review-item">
    <h4><label><input type="checkbox" checked={selected} onChange={(e) => { onSelect(e.target.checked); }} /> {row.entry ? row.entry.title ?? say("未提供题名", "Title not provided") : say("书目来源不可用", "Bibliography source unavailable")}</label></h4>
    {row.entry && row.projection && <p>{say("作者", "Authors")}: {row.projection.authors.length ? row.projection.authors.join("; ") : say("未提供", "Not provided")} · {say("年份", "Year")}: {row.projection.year ?? say("未提供", "Not provided")} · DOI: {row.entry.doi ?? say("未提供", "Not provided")} · {say("引用键", "Citation key")}: {row.entry.citekey} · {say("版本", "Version")}: {row.entry.version ?? say("未提供", "Not provided")}</p>}
    <p>{say("条目", "Entry")}: {row.entry?.id ?? row.id} · {say("内容摘要", "Content digest")}: {row.entry?.contentDigest ?? row.sources[0]?.entryDigest}</p>
    <p>{say("决定", "Decision")}: {row.decision ? `${label(row.decision.decision)} · ${label(row.decision.scope)} · ${row.decision.reason}` : say("未处理", "Unprocessed")} {row.needsReview ? `· ${say("需要重新确认", "Reconfirmation needed")}` : ""}</p>
    <p>{say("材料状态", "Material status")}: {label(row.materialStatus)} · {say("关联不代表已经阅读", "A link does not mean the material has been read")}</p>
    <details><summary>{say("来源版本、冲突和决定历史", "Source versions, conflicts and decision history")}</summary>
      <ul>{row.sources.map((source) => <li key={`${source.artifactId}:${source.revisionId}:${source.entryId}`}>{source.artifactId} / {source.revisionId} · {source.entryId} · {source.entryDigest} · {label(source.state)} · {say("采纳回执", "Adoption receipt")}: {source.receiptId} · {say("导入批次摘要", "Import batch digest")}: {source.batchDigest ?? say("未提供", "Not provided")}{source.queryProvenance?.map((query, i) => <details key={`${query.itemDigest}:${i}`}><summary>{say("Crossref 查询来源", "Crossref query provenance")} · {label(query.state)}</summary><p>{say("查询", "Query")}: {query.query.kind} · {query.query.value} · {say("时间", "Time")}: {query.retrievedAt}</p><p>{say("返回范围", "Returned range")}: {query.returnedRecords} / {query.totalRecords ?? say("未知", "Unknown")} · {say("未返回", "Not returned")}: {query.unprocessedRecords ?? say("未知", "Unknown")} · {say("结果项序号", "Result index")}: {query.resultIndex}</p><p>{say("响应摘要", "Response digest")}: {query.responseDigest ?? say("未提供", "Not provided")} · {say("结果项摘要", "Item digest")}: {query.itemDigest}</p><details><summary>{say("查询结果、转换和更正线索", "Query item, conversion and correction clues")}</summary><pre className="kernel-json">{JSON.stringify({ item: query.item, conversion: query.conversion, clues: query.clues }, null, 2)}</pre></details></details>)}</li>)}</ul>
      {row.conflicts.length > 0 && <ul>{row.conflicts.map((conflict, i) => <li key={`${conflict.kind}:${conflict.entryId}:${i}`}>{label(conflict.kind)} · {conflict.entryId} · {say("仅为线索，不能证明同一文献", "A clue, not proof of identity")}</li>)}</ul>}
      {row.history.length === 0 ? <p>{say("暂无决定历史", "No decision history")}</p> : <ol>{row.history.map((item, i) => <li key={`${item.revision}:${i}`}>{label(item.decision)} · {label(item.scope)} · {item.reason} · {say("规则版本", "Rule version")}: {item.rulesRevision}</li>)}</ol>}
      {(row.linkHistory?.length ?? 0) > 0 && <><p>{say("材料关联历史", "Material link history")}</p><ol>{row.linkHistory?.map((item) => <li key={`${item.revision}:${item.linkId}`}>{item.action === "link" ? say("建立关联", "Linked") : say("撤销关联", "Unlinked")} · {item.linkId} · {item.reason}</li>)}</ol></>}
    </details>
    <fieldset disabled={disabled}><legend>{say("记录或修订人工决定", "Record or revise your decision")}</legend>
      <label>{say("决定", "Decision")} <select aria-label={say("决定", "Decision")} value={decision} onChange={(e) => { setDecision(e.target.value); }}><option value="include">{label("include")}</option><option value="exclude">{label("exclude")}</option><option value="pending">{label("pending")}</option><option value="withdraw">{say("撤回既有决定", "Withdraw existing decision")}</option></select></label>
      <label>{say("依据范围", "Basis scope")} <select aria-label={say("依据范围", "Basis scope")} value={scope} onChange={(e) => { setScope(e.target.value); }}><option value="metadata">{label("metadata")}</option><option value="abstract">{label("abstract")}</option><option value="full_text">{label("full_text")}</option><option value="other">{label("other")}</option></select></label>
      <label>{say("决定理由", "Reason")} <textarea aria-label={say("决定理由", "Decision reason")} rows={2} value={reason} onChange={(e) => { setReason(e.target.value); }} /></label>
      <Button disabled={!reason.trim() || (decision === "withdraw" && !row.decision)} onClick={() => { preview({ operation: "decide", entryId: row.id, decision, reason: reason.trim(), scope }); }}>{say("预览决定", "Preview decision")}</Button>
    </fieldset>
    <fieldset disabled={disabled}><legend>{say("确认实际材料关联", "Confirm a link to supplied material")}</legend>
      {row.links.length > 0 && <label>{say("撤销关联的理由", "Reason for unlinking")} <textarea aria-label={say("撤销关联的理由", "Reason for unlinking")} rows={2} value={unlinkReason} onChange={(e) => { setUnlinkReason(e.target.value); }} /></label>}
      {row.links.map((link) => <div key={link.id}><p>{label(link.part)} · {label(link.providedCoverage)} · {link.artifactId} / {link.revisionId} · {label(link.state)} · {say("解析", "Parsing")}: {label(link.availability)} · {label(link.readState)}</p><p>{say("关联理由", "Link reason")}: {link.reason} · {say("解析缺口", "Parsing gaps")}: {link.gaps.length ? link.gaps.join("; ") : say("无记录", "None recorded")}</p><Button disabled={!unlinkReason.trim()} onClick={() => { preview({ operation: "unlink", entryId: row.id, linkId: link.id, reason: unlinkReason.trim() }); }}>{say("预览撤销关联", "Preview unlink")}</Button></div>)}
      <label>{say("材料及确切版本", "Material and exact revision")} <select aria-label={say("材料及确切版本", "Material and exact revision")} value={material} onChange={(e) => { setMaterial(e.target.value); }}><option value="">{say("选择已提供的材料", "Choose supplied material")}</option>{sources.materials.map((item) => <option key={`${item.artifactId}|${item.revisionId}`} value={`${item.artifactId}|${item.revisionId}`}>{item.name} · {item.revisionId} · {label(item.availability)}</option>)}</select></label>
      {current && <p>{say("解析状态", "Parsing status")}: {label(current.availability)} · {say("缺口", "Gaps")}: {current.gaps.length ? current.gaps.join("; ") : say("无记录", "None recorded")}</p>}
      <label>{say("实际提供部分", "Supplied part")} <select aria-label={say("实际提供部分", "Supplied part")} value={part} onChange={(e) => { setPart(e.target.value); }}><option value="abstract">{label("abstract")}</option><option value="full_text">{label("full_text")}</option><option value="appendix">{label("appendix")}</option><option value="other">{label("other")}</option></select></label>
      <label>{say("该部分的提供完整性", "Completeness of this supplied part")} <select aria-label={say("该部分的提供完整性", "Completeness of this supplied part")} value={providedCoverage} onChange={(e) => { setProvidedCoverage(e.target.value); }}><option value="">{say("明确选择提供范围", "Choose supplied coverage")}</option><option value="complete">{say("完整提供该部分", "This part supplied in full")}</option><option value="partial">{say("只提供该部分的节选", "Only an excerpt of this part")}</option><option value="unknown">{say("提供完整性未知", "Completeness unknown")}</option></select></label>
      <label>{say("确认关联的理由", "Reason for this link")} <textarea aria-label={say("确认关联的理由", "Reason for this link")} rows={2} value={linkReason} onChange={(e) => { setLinkReason(e.target.value); }} /></label>
      <Button disabled={!current || !providedCoverage || !linkReason.trim()} onClick={() => { if (current) preview({ operation: "link", entryId: row.id, artifactId: current.artifactId, revisionId: current.revisionId, part, providedCoverage, reason: linkReason.trim() }); }}>{say("预览关联", "Preview link")}</Button>
    </fieldset>
  </article>;
}

export function LiteratureRegisterPanel({ projectId, en, readOnly }: { projectId: string; en: boolean; readOnly: boolean }) {
  const say: Say = (zh, english) => en ? english : zh;
  const [data, setData] = useState<LiteratureRegisterDto>(), [sources, setSources] = useState<RegisterSourcesDto>({ bibliographies: [], materials: [] });
  const [offset, setOffset] = useState(0), [bibliographies, setBibliographies] = useState<string[]>([]), [selected, setSelected] = useState<string[]>([]);
  const [question, setQuestion] = useState(""), [rules, setRules] = useState(""), [goal, setGoal] = useState("");
  const [exportFormat, setExportFormat] = useState<"bibtex" | "ris" | "csl-json">("bibtex");
  const [exports, setExports] = useState<{ bibliography: { name: string; candidateId: string | null; totalEntries: number; unavailable: unknown[] }; readable: { name: string; candidateId: string }; structured: { name: string; candidateId: string } }>();
  const [pending, setPending] = useState<{ input: Operation; previewHash: string; summary: unknown }>(), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState<"" | "saved" | "prepared" | "exported" | "cancelled">("");
  const requestIds = useRef(new Map<string, string>());
  const load = async (page = offset) => {
    const [view, sourceList] = await Promise.all([
      researchRoomApi.kernel(projectId, "workflow_register_read", { input: { offset: page, limit: 20 } }, decodeLiteratureRegister),
      researchRoomApi.kernel(projectId, "workflow_register_sources", { input: {} }, decodeRegisterSources),
    ]);
    setData(view); setSources(sourceList);
  };
  useEffect(() => { let live = true; void load(offset).catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : "operation_failed"); }); return () => { live = false; }; }, [projectId, offset]);
  useEffect(() => { setQuestion(data?.rules?.question ?? ""); setRules(data?.rules?.rules ?? ""); }, [data?.rules?.revision]);
  const act = async (work: () => Promise<void>) => { setBusy(true); setError(""); setNotice(""); try { await work(); } catch (e) { setError(e && typeof e === "object" && "code" in e ? String(e.code) : e instanceof Error ? e.message : "operation_failed"); } finally { setBusy(false); } };
  const preview = (operation: Operation) => void act(async () => {
    if (!data) throw Error("register_not_loaded");
    const base = { ...operation, expectedRevision: data.revision }, key = JSON.stringify(base);
    let requestId = requestIds.current.get(key); if (!requestId) { requestId = crypto.randomUUID(); requestIds.current.set(key, requestId); }
    const input = { ...base, requestId };
    const result = await researchRoomApi.kernel(projectId, "workflow_register_preview", { input }, decodeLocalJson) as { previewHash?: unknown; summary?: unknown };
    if (typeof result.previewHash !== "string") throw Error("invalid_register_preview");
    setPending({ input, previewHash: result.previewHash, summary: result.summary });
  });
  const commit = () => void act(async () => {
    if (!pending) return;
    await researchRoomApi.kernel(projectId, "workflow_register_mutate", { input: { ...pending.input, previewHash: pending.previewHash } }, decodeLocalJson);
    setPending(undefined); setExports(undefined); await load(); setNotice("saved");
  });
  const prepareExport = () => void act(async () => {
    const result = await researchRoomApi.kernel(projectId, "workflow_register_export", { input: { entryIds: selected, format: exportFormat } }, decodeLocalJson) as typeof exports;
    if (result?.readable.candidateId === undefined || !result.structured.candidateId || !Array.isArray(result.bibliography.unavailable)) throw Error("invalid_register_export");
    setExports(result);
    setNotice("prepared");
  });
  const saveExport = (candidateId: string) => void act(async () => {
    const session = await researchRoomApi.kernelSession();
    const reply = await requireLocalValue(desktop()).methods.exportMaterial({ projectId, sessionGeneration: session.sessionGeneration, candidateId, part: "original" });
    if (!reply.ok) throw new ResearchRoomApiError(reply.error?.code ?? "operation_failed", "", true, reply.error?.reasons ?? []);
    setNotice(decodeRegisterExportReply(reply.value));
  });
  return <details className="kernel-workflow-panel literature-register"><summary>{say("项目文献清单、人工筛选与材料关联", "Project literature register, screening and material links")}</summary>
    <p>{say("从已采纳的书目版本加入清单；决定属于作者，材料关联不会声称已经阅读。", "Add adopted bibliography revisions to the register. Decisions belong to the author; linking material does not claim it has been read.")}</p>
    {error && <p role="alert">{say("操作未完成，原决定与输入保持不变。", "The operation did not complete; existing decisions and your input are retained.")} ({error})</p>}{notice && <p role="status">{notice === "saved" ? say("已保存；重新打开项目后仍可继续。", "Saved; it can be resumed after reopening the project.") : notice === "prepared" ? say("已准备导出，请选择要保存的文件。", "Export prepared; choose the files to save.") : notice === "cancelled" ? say("已取消保存，未写入文件。", "Save cancelled; no file was written.") : say("已保存所选文件。", "The selected file was saved.")}</p>}
    <fieldset disabled={busy || readOnly || !data}><legend>{say("从已采纳书目加入或更新", "Add or update from adopted bibliography")}</legend>
      {sources.bibliographies.length === 0 && <p>{say("尚无已采纳书目。先导入候选，再在材料与来源中完成采纳。", "No adopted bibliography yet. Import a candidate and adopt it in Materials and sources first.")}</p>}
      {sources.bibliographies.map((source) => { const key = `${source.artifactId}|${source.revisionId}`; return <label key={key}><input type="checkbox" checked={bibliographies.includes(key)} onChange={(e) => { setBibliographies((old) => e.target.checked ? [...old, key] : old.filter((item) => item !== key)); }} /> {source.title} · {source.revisionId} · {source.entryCount} {say("条", "entries")}</label>; })}
      <Button disabled={!bibliographies.length} onClick={() => { preview({ operation: "sync", sources: sources.bibliographies.filter((item) => bibliographies.includes(`${item.artifactId}|${item.revisionId}`)).map(({ artifactId, revisionId }) => ({ artifactId, revisionId })) }); }}>{say("预览加入与变化", "Preview additions and changes")}</Button>
    </fieldset>
    <fieldset disabled={busy || readOnly || !data}><legend>{say("当前筛选集合的研究问题与规则", "Research question and rules for this screening set")}</legend>
      <p>{say("规则变更保留原决定；旧决定需要重新确认。", "Changing rules keeps previous decisions and requires reconfirmation.")} {say("当前版本", "Current version")}: {data?.rules?.revision ?? say("尚未设置", "Not set")}</p>
      {(data?.rulesHistory?.length ?? 0) > 0 && <details><summary>{say("查看规则历史", "Inspect rules history")}</summary><ol>{data?.rulesHistory?.map((item) => <li key={item.revision}>{say("版本", "Version")} {item.revision} · {item.question} · {item.rules}</li>)}</ol></details>}
      <label>{say("研究问题", "Research question")} <textarea aria-label={say("研究问题", "Research question")} rows={2} value={question} onChange={(e) => { setQuestion(e.target.value); }} /></label>
      <label>{say("适用规则", "Applicable rules")} <textarea aria-label={say("适用规则", "Applicable rules")} rows={3} value={rules} onChange={(e) => { setRules(e.target.value); }} /></label>
      <Button disabled={!question.trim() || !rules.trim()} onClick={() => { preview({ operation: "rules", question: question.trim(), rules: rules.trim() }); }}>{say("预览规则版本", "Preview rules version")}</Button>
    </fieldset>
    {data && <><p role="status">{say("总条目", "Total entries")}: {data.total} · {say("未处理", "Unprocessed")}: {data.unprocessed} · {say("本批", "This page")}: {data.entries.length} · {say("已选择", "Selected")}: {selected.length}</p>
      <div className="kernel-actions"><Button disabled={offset === 0 || busy} onClick={() => { setOffset(Math.max(0, offset - data.limit)); }}>{say("上一批", "Previous page")}</Button><Button disabled={offset + data.entries.length >= data.total || busy} onClick={() => { setOffset(offset + data.limit); }}>{say("下一批", "Next page")}</Button><Button disabled={!data.entries.length || busy} onClick={() => { setExports(undefined); setSelected((old) => [...new Set([...old, ...data.entries.map((item) => item.id)])]); }}>{say("选择本批", "Select this page")}</Button><Button disabled={!selected.length || busy} onClick={() => { setExports(undefined); setSelected([]); }}>{say("清除选择", "Clear selection")}</Button></div>
      {data.entries.map((row) => <Entry key={row.id} row={row} selected={selected.includes(row.id)} onSelect={(checked) => { setExports(undefined); setSelected((old) => checked ? [...old, row.id] : old.filter((id) => id !== row.id)); }} sources={sources} say={say} disabled={busy || readOnly} preview={preview} />)}
      <fieldset disabled={busy || readOnly}><legend>{say("保存矩阵准备", "Save evidence matrix preparation")}</legend><p>{say("只有当前有效的纳入决定及其材料关系会进入材料输入；缺少材料的条目仍保留在缺口清单。保存准备不会调用模型。", "Only current inclusion decisions and their linked materials enter the input. Entries missing materials remain in the gaps. Saving a preparation does not call a model.")}</p><label>{say("提取目标", "Extraction goal")} <textarea aria-label={say("提取目标", "Extraction goal")} rows={2} value={goal} onChange={(e) => { setGoal(e.target.value); }} /></label><Button disabled={!selected.length || !goal.trim()} onClick={() => { preview({ operation: "prepare", entryIds: selected, extractionGoal: goal.trim() }); }}>{say("预览并保存准备", "Preview and save preparation")}</Button></fieldset>
      {data.preparations.length > 0 && <section><h4>{say("已保存的矩阵准备", "Saved matrix preparations")}</h4>{data.preparations.map((preparation) => <article key={preparation.id}><p>{preparation.question} · {preparation.extractionGoal} · {preparation.state === "current" ? say("当前有效", "Current") : say("来源或决定已变化，需重新准备", "Sources or decisions changed; prepare again")}</p><p>{say("材料版本", "Material revisions")}: {preparation.materials.length} · {say("条目关联", "Entry links")}: {preparation.relations.length} · {say("缺材料条目", "Entries missing material")}: {preparation.missing.length}</p><LiteraturePreparationSummary preparation={preparation} sources={sources} entries={data.entries} en={en} /><Button disabled={readOnly} onClick={() => window.dispatchEvent(new CustomEvent("sestina-author-matrix-open", { detail: { preparationId: preparation.id } }))}>{say("作者整理证据", "Organize author evidence")}</Button><Button disabled={preparation.state !== "current"} onClick={() => window.dispatchEvent(new CustomEvent("sestina-register-literature-prefill", { detail: { preparationId: preparation.id } }))}>{say("接续矩阵任务准备", "Continue to matrix task preparation")}</Button></article>)}</section>}
      <fieldset disabled={busy || readOnly || !selected.length || !desktop()}><legend>{say("导出所选条目", "Export selected entries")}</legend><p>{say("筛选与关联清单不包含原始全文或未选材料。", "The screening and link list excludes original full texts and unselected material.")}</p><label>{say("书目交换格式", "Bibliography exchange format")} <select aria-label={say("书目交换格式", "Bibliography exchange format")} value={exportFormat} onChange={(e) => { setExportFormat(e.target.value as typeof exportFormat); setExports(undefined); }}><option value="bibtex">BibTeX</option><option value="ris">RIS</option><option value="csl-json">CSL JSON</option></select></label><Button onClick={prepareExport}>{say("准备所选条目导出", "Prepare selected exports")}</Button>{exports && <><p>{say("可导出书目条目", "Available bibliography entries")}: {exports.bibliography.totalEntries} · {say("不可用来源", "Unavailable sources")}: {exports.bibliography.unavailable.length}</p>{exports.bibliography.unavailable.length > 0 && <p>{say("不可用条目仍保留在可读及结构化清单中。", "Unavailable entries remain in the readable and structured lists.")}</p>}<Button disabled={!exports.bibliography.candidateId} onClick={() => { if (exports.bibliography.candidateId) saveExport(exports.bibliography.candidateId); }}>{say("保存所选书目", "Save selected bibliography")}</Button><Button onClick={() => { saveExport(exports.readable.candidateId); }}>{say("保存可读筛选与关联清单", "Save readable screening and links")}</Button><Button onClick={() => { saveExport(exports.structured.candidateId); }}>{say("保存结构化筛选与关联记录", "Save structured screening and links")}</Button></>}</fieldset>
    </>}
    {pending && <section aria-label={say("待确认预览", "Pending confirmation preview")}><h4>{say("检查本次操作", "Inspect this action")}</h4><p>{say("操作", "Action")}: {({ sync: say("加入书目版本", "Add bibliography revisions"), rules: say("保存筛选规则", "Save screening rules"), decide: say("记录人工决定", "Record author decision"), link: say("关联材料", "Link material"), unlink: say("撤销材料关联", "Remove material link"), prepare: say("保存矩阵准备", "Save matrix preparation") } as Record<string, string>)[pending.input.operation]}</p>
      {typeof pending.input.entryId === "string" && <p>{say("文献条目", "Entry")}: {data?.entries.find((entry) => entry.id === pending.input.entryId)?.entry?.title ?? pending.input.entryId}</p>}
      {typeof pending.input.question === "string" && <p>{say("研究问题", "Research question")}: {pending.input.question}</p>}
      {typeof pending.input.rules === "string" && <p>{say("适用规则", "Applicable rules")}: {pending.input.rules}</p>}
      {typeof pending.input.decision === "string" && <p>{say("决定与依据", "Decision and basis")}: {({ include: say("纳入", "Include"), exclude: say("排除", "Exclude"), pending: say("待定", "Pending"), withdraw: say("撤回", "Withdraw") } as Record<string, string>)[pending.input.decision]} · {({ metadata: say("题名／元数据", "Title / metadata"), abstract: say("摘要", "Abstract"), full_text: say("正文", "Full text"), other: say("其他", "Other") } as Record<string, string>)[String(pending.input.scope)]}</p>}
      {typeof pending.input.reason === "string" && <p>{say("理由", "Reason")}: {pending.input.reason}</p>}
      {typeof pending.input.revisionId === "string" && <p>{say("材料版本与部分", "Material revision and part")}: {sources.materials.find((item) => item.revisionId === pending.input.revisionId)?.name ?? pending.input.artifactId as string} · {pending.input.revisionId} · {({ abstract: say("摘要", "Abstract"), full_text: say("正文", "Full text"), appendix: say("附录", "Appendix"), other: say("其他", "Other") } as Record<string, string>)[String(pending.input.part)]}</p>}
      {typeof pending.input.providedCoverage === "string" && <p>{say("提供完整性", "Supplied coverage")}: {({ complete: say("完整提供该部分", "This part supplied in full"), partial: say("只提供节选", "Only an excerpt supplied"), unknown: say("未知", "Unknown") } as Record<string, string>)[pending.input.providedCoverage]}</p>}
      {pending.input.operation === "sync" && <ul>{(pending.input.sources as { artifactId: string; revisionId: string }[]).map((item) => <li key={`${item.artifactId}:${item.revisionId}`}>{sources.bibliographies.find((source) => source.artifactId === item.artifactId && source.revisionId === item.revisionId)?.title ?? item.artifactId} · {item.revisionId}</li>)}</ul>}
      {pending.input.operation === "prepare" && Boolean(pending.summary) && <LiteraturePreparationSummary preparation={pending.summary as import("../../api/literature-register-dto.js").RegisterPreparationDto} sources={sources} entries={data?.entries ?? []} en={en} />}
      <details><summary>{say("查看操作的技术记录", "Inspect action technical record")}</summary><pre className="kernel-json">{JSON.stringify(pending.summary, null, 2)}</pre></details><p>{say("下一步由可信窗口再次确认确切操作。", "The trusted window will confirm the exact action next.")}</p><div className="kernel-actions"><Button disabled={busy || readOnly} onClick={commit}>{say("继续可信确认", "Continue to trusted confirmation")}</Button><Button disabled={busy} onClick={() => { setPending(undefined); }}>{say("取消预览", "Cancel preview")}</Button></div></section>}
  </details>;
}
