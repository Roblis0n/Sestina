import { agentFail, kernelBytesHash, kernelHash, type ManuscriptDocument, type ResultsSourceRef } from "@sestina/research";
import type { KernelManuscriptHandoff } from "./kernel-manuscript-handoff.js";
import type { RevisionDeliveryOptions } from "./kernel-revision-selection.js";
import { KernelRevisionDeliveries } from "./kernel-revision-deliveries.js";
import { KernelOpinions } from "./kernel-opinions.js";
import { version } from "./kernel-observation-source.js";
import { verifyObservationCorrectionPairs } from "./kernel-observation-reanalysis.js";
import { analysisUnitSummaries, analysisUnitsEvidence } from "./kernel-analysis-units.js";
import { analysisTableJoinOverallObservationDetails } from "./kernel-analysis-table-join-comparison.js";

function graph(doc:ManuscriptDocument, refs:readonly ResultsSourceRef[]) {
  const blocks = doc.sections.flatMap(s => s.blocks);
  const fig = blocks.find(b => b.kind === "figure" && kernelHash(b.resultRefs) === kernelHash(refs));
  const table = blocks.find(b => b.kind === "table" && b.resultRefs.some(r => kernelHash(r) === kernelHash(refs[1])));
  if (!fig?.figureRef || !table || !doc.selection.results) agentFail("relation_mismatch");
  return { figure:fig.figureRef, caption:fig.figureCaption, alt:fig.figureAltText,
    results:doc.selection.results, tableTitle:table.tableTitle, table:table.text };
}

export function correctionDelivery(handoff:KernelManuscriptHandoff, options:RevisionDeliveryOptions,
  manuscript:{manuscriptId:string;draftId:string;artifactId:string;revisionId:string}, document:ManuscriptDocument,
  csvCell:(v:string|number)=>string) {
  const { materials, manuscripts, runs, db, projectId } = handoff;
  const { manuscriptId } = manuscript;
  const { historyId, beforeRefs, afterRefs, includeRecords } = options.correction ?? agentFail("invalid_record");
  const history = new KernelRevisionDeliveries(db,projectId).history({manuscriptId,historyId});
  const base = history.selection;
  if (base.revisionId !== options.tracked?.baseRevisionId || base.artifactId !== manuscript.artifactId)
    agentFail("revision_delivery_manuscript_mismatch");
  const previous = manuscripts.read({manuscriptId,draftId:base.draftId});
  if (previous.adoption?.revisionId !== base.revisionId) agentFail("receipt_mismatch");
  const old = graph(previous.manuscript,beforeRefs), next = graph(document,afterRefs);
  if (old.results.artifactId !== next.results.artifactId || old.figure.artifactId !== next.figure.artifactId ||
      old.results.revisionId === next.results.revisionId || old.figure.revisionId === next.figure.revisionId) agentFail("relation_mismatch");
  const { correction, sides } = verifyObservationCorrectionPairs(materials,beforeRefs,afterRefs);
  const { current, ...frozen } = correction;
  void current;
  const entry = options.entries[0] ?? agentFail("invalid_record");
  const opinions = new KernelOpinions(db,projectId);
  const reply = opinions.deliverySelection({manuscriptId,draftId:manuscript.draftId,artifactId:manuscript.artifactId,
    revisionId:manuscript.revisionId,...entry});
  const prior = base.revisionDelivery.entries.flatMap(e => {
    const p = opinions.deliverySelection({ manuscriptId,draftId:base.draftId, artifactId:base.artifactId,
      revisionId:base.revisionId,replies:e.replies,matrix:e.matrix,reportIds:e.reportIds });
    if (p.roundCandidateId !== reply.roundCandidateId) agentFail("relation_mismatch");
    return p.itemIds.map(itemId => ({itemId,replies:e.replies,matrix:e.matrix,
      evidence:p.authorClaimBindings?.filter(row => row.itemIds.includes(itemId)).map(row=>row.binding.id) ?? [],
      groupAttachment:e.groupObservations?.itemId === itemId, overallAttachment:!!e.overallObservations}));
  });
  if (kernelHash(prior.map(i=>i.itemId).sort()) !== kernelHash([...reply.itemIds].sort())) agentFail("relation_mismatch");
  for (const item of reply.frozenScope.items) {
    if (item.target.status !== "confirmed" || item.target.revisionId !== manuscript.revisionId ||
        item.target.structured?.draftId !== manuscript.draftId) agentFail("opinion_binding_changed");
    for (const ref of afterRefs) {
      const link = reply.authorAssociations?.find(a => a.itemId === item.itemId && a.fact.kind === "analysis_units" &&
        kernelHash(a.fact.sourceRef) === kernelHash(ref) && a.fact.version.revisionId === manuscript.revisionId);
      if (!link || !item.responses.every(r => r.claimBindings.some(b => b.referenceId === link.id)))
        agentFail("opinion_binding_changed");
    }
  }
  const files: {name:string;text:string}[] = [];
  const add = (name:string,text:string) => files.push({name,text});
  const csv = (name:string,values:(string|number)[][]) => add(name,"\uFEFF"+values.map(row=>row.map(csvCell).join(",")).join("\r\n")+"\r\n");
  const summary = (ref:ResultsSourceRef) => {
    const row = analysisUnitSummaries(materials,ref).find(r => r.group.kind === "overall") ?? agentFail("result_unproven");
    const supplement = row.supplement && row.supplement.createdAt <= materials.candidate(reply.replyDraftCandidateId).createdAt
      ? row.supplement : null;
    const units = analysisUnitsEvidence(materials,{sourceRef:ref, group:row.group, confirmationDigest:row.confirmationDigest,
      ...(supplement ? {candidateId:supplement.candidateId}:{})});
    const {inputRows, effectiveRows, missingValues, excludedDuplicates, distinctSubjects, recordMean, preparedDigest} = units;
    const sum = units.rows.reduce((n,r)=>n+(r.status === "included" ? r.value ?? agentFail("result_unproven") : 0),0);
    return { units, stats:{inputRows,effectiveRows,missingValues,excludedDuplicates,distinctSubjects,sum,recordMean,preparedDigest,supplement} };
  };
  const {record,column,original,replacement,reason,line,endLine,observation,corrected} = correction;
  const details = analysisTableJoinOverallObservationDetails(materials,{resultRef:afterRefs[0],newSourceRef:afterRefs[1]});
  const explain = ["# 原始观测更正说明", "", options.document.preface, "",
    "## 更正范围", "", observation.name + " 的第 " + String(record) + " 条数据记录（含表头 CSV 第 " + String(line) +
    (endLine !== line ? "–" + String(endLine) : "") + " 行），字段「" + column + "」由「" + original + "」更正为「" + replacement + "」。其余字段和记录顺序未变。",
    "",reason,"","## 固定对照表，比较更正前后","",
    "| 对照表 | 统计范围 | 有效观测数 | 均值 |","|---|---|---:|---:|"];
  const values:(string|number)[][] = [["对照表版本","分组类型","分组","原有效数","原均值","原状态","新有效数","新均值","新状态"]];
  const summaries:string[]=[];
  const compare = sides.map(({reference,rows},i) => {
    const before = summary(beforeRefs[i] ?? agentFail("invalid_record"));
    const ref = afterRefs[i] ?? agentFail("invalid_record"), after = summary(ref);
    const name = "第"+String(reference.version)+"版";
    for (const row of rows) {
      const group = row.kind === "overall" ? "总体" : row.group ?? "缺失分组";
      const state = (v:typeof row.before) => v.reason === "group_absent" ? "未出现" : v.reason === "no_valid_values" ? "无有效值" : "有效";
      const show = (v:typeof row.before) => v.mean === null ? state(v) : String(v.mean);
      explain.push("| "+name+" | "+group.replaceAll("|","\\|")+" | "+String(row.before.effectiveRows)+" → "+
        String(row.after.effectiveRows)+" | "+show(row.before)+" → "+show(row.after)+" |");
      values.push([reference.version,row.kind,group,row.before.effectiveRows,row.before.mean ?? "",state(row.before),
        row.after.effectiveRows,row.after.mean ?? "",state(row.after)]);
    }
    const describe = (v:typeof before.stats) => String(v.inputRows)+" 条输入，"+String(v.missingValues)+" 条数值缺失，"+
      String(v.excludedDuplicates)+" 条重复排除，"+String(v.distinctSubjects ?? "未知")+" 个有效主体。按记录计算为 "+
      String(v.sum)+" ÷ "+String(v.effectiveRows)+" = "+String(v.recordMean ?? "未定义")+"。"+
      (v.supplement ? "主体等权均值为 "+String(v.supplement.subjectMean)+"，与记录均值相差 "+
        String(Number(v.supplement.difference?.toPrecision(12)))+"。" : "");
    summaries.push("**"+name+"对照表**","","更正前，"+describe(before.stats),"","更正后，"+describe(after.stats),"");
    if (includeRecords) {
      const stats = runs.candidateText(ref.runId,ref.output.candidateId);
      if (kernelBytesHash(stats) !== ref.output.digest || Buffer.byteLength(stats) !== ref.output.bytes) agentFail("source_changed");
      const dir = "更正依据/"+name+"/";
      add(dir+"statistics.json",stats);
      csv(dir+"分组与计入.csv",[["数据记录号","主体","对照表记录号","分组","数值","计入状态","重复于记录号"],
        ...after.units.rows.map(r=>[r.sourceRecord,r.subject ?? "",r.referenceRecord ?? "",r.group ?? "",r.value ?? "",r.status,r.duplicateOf ?? ""])]);
      if (after.stats.supplement) {
        csv(dir+"主体贡献.csv",[["主体","有效观测数","主体均值"],...after.units.subjects.map(s=>[s.subject,s.effectiveRows,s.mean ?? ""])]);
        add(dir+"等权补充.json",materials.read({candidateId:after.stats.supplement.candidateId}).text);
      }
    }
    return {reference,rows,before:before.stats,after:after.stats};
  });
  const mapping = [details.old,details.next].map((d,i)=>{
      const r = details.rows.find(r=>r.observationRecord===record) ?? agentFail("result_unproven");
      const v = i ? r.after : r.before;
      return "第 "+String(d.reference.version)+" 版对照表中，第 "+String(record)+" 条观测"+
        (v.referenceRecord === null ? "未匹配对照记录" : "匹配到对照记录 "+String(v.referenceRecord)+"，分组为"+(v.group ?? "缺失"))+
        (v.counted ? "，计入总体均值。" : v.reason === "missing_value" ? "，因数值缺失未计入均值。" : "，因重复处理未计入均值。");
    });
  explain.push("",...summaries,"## 固定更正后观测，比较分组映射","",
    ...mapping,"", "各侧沿用原执行的关联键、字段、缺失标记和重复规则。精确方法、准备摘要、输入版本和输出身份见返修来源与版本索引。",
    "","## 查阅新旧稿","","原正式稿 v"+String(previous.manuscript.version)+"，本次正式稿 v"+String(document.version)+"。"+
    "原数据和原交付保留为历史依据。接受或拒绝 Word 正文修订仅影响标记的文字，统计表、图形、题注及部分生成内容保留目标版本。完整旧版请查原正式清洁稿。",
    "","原交付记录 "+historyId,"","原观测版本 "+observation.revisionId,"","更正版本 "+corrected.revisionId,"");
  add("更正说明.md",explain.join("\n"));
  csv("表图更正前后对照.csv",values);
  add("表1与图1对照.md",["# 统计表与图形对照","",...[old,next].flatMap((g,i)=>[i?"## 更正后":"## 更正前","",
    g.tableTitle ?? "统计表","",g.table,"",g.caption ?? "研究图形","",g.alt ?? "",""])].join("\n"));
  if (includeRecords) {
    const data = materials.export({...version(corrected),part:"original"}).bytes.toString("utf8");
    if (kernelBytesHash(data) !== corrected.digest) agentFail("source_changed");
    add("更正依据/更正后观测表.csv",data);
  }
  const method = summary(afterRefs[0] ?? agentFail("invalid_record")).units.method;
  const responseEvidence:string[]=[];
  if (includeRecords && options.correction?.numberedReferences) {
    const affected = details.rows.find(r => r.observationRecord === record) ?? agentFail("result_unproven");
    responseEvidence.push(...mapping);
    const group = affected.after.group;
    if (group !== null) {
      for (const [i, side] of compare.entries()) {
        const groupRows = details.rows.filter(row => (i ? row.after : row.before).group === group);
        const included = groupRows.filter(row => (i ? row.after : row.before).counted);
        const result = side.rows.find(row => row.kind === "group" && row.group === group)?.after;
        if (!result && !groupRows.length) continue;
        if (result?.effectiveRows !== included.length) agentFail("result_unproven");
        const single = included.length === 1 ? included[0] : undefined;
        responseEvidence.push("第 " + String(side.reference.version) + " 版中，分组「" + group + "」有 " +
          String(groupRows.length) + " 条记录，有效观测数为 " + String(included.length) +
          (single ? "（观测表第 " + String(single.observationRecord) + " 条）" : "") +
          (result.mean === null ? "，无有效均值。" : "，均值为 " + String(result.mean) + "。"));
      }
    }
  }
  return {files, responseEvidence, index:{...frozen,historyId,baseRevisionId:base.revisionId,old,next,prior,compare,method,includeRecords}};
}
