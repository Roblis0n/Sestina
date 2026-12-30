import { describe, expect, it } from "vitest";
import { writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  compareReproductionTarget, computeAnalysisStatistics, kernelHash,
  parseAnalysisDataset, parseAnalysisMethod, parseReproductionContract,
  parseResultsSourceProjection, resultsSourceId,
  type ReproductionTarget, type ResultsSourceProjection, type AnalysisMethodWelch,
} from "@sestina/research";
import { KernelReproduction, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { AnalysisJobService, configureWindowsAnalysisRuntime, LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { agentFixture } from "./agent-fixture.js";

const method = parseAnalysisMethod({
  schemaVersion: "1.0.0", id: "welch-two-sample", version: "1.0.0",
  variables: { subject: null, group: "group", value: "score" }, missing: "exclude_value_keep_record", duplicates: "keep_all", seed: 0,
  preparation: { version: "1.0.0", numericConversion: "strict_decimal", missingMarkers: {}, dictionary: { valueMeaning: "Score", unit: "points", observationUnit: "person", sampleUnit: "person" } },
  comparison: { referenceGroup: "A", comparisonGroup: "B" }, independence: { design: "independent", rationale: "Declared by the researcher" }, algorithm: "sestina-welch/1.0.0",
});
const digest = kernelHash("fixture");
function sourceFor(rows: { group: string; score: number }[]) {
  const statistics = computeAnalysisStatistics(parseAnalysisDataset(JSON.stringify(rows), "json", method), method);
  const ref = { schemaVersion: "1.0.0", sourceKind: "analysis-job", projectId: "project", runId: "run", jobAttemptId: "job", ownerTaskId: "task", ownerAgentId: "agent", goalRevision: 1, grantRevision: 1,
    executionIdentity: digest, manifestDigest: digest, inputSnapshotDigest: digest, methodDigest: kernelHash(method), input: { artifactId: "artifact", revisionId: "revision", digest, originalDigest: digest, parser: "json/1" }, output: { candidateId: "candidate", name: "statistics.json", digest: kernelHash(statistics), bytes: 100 } };
  const projection = parseResultsSourceProjection({ sourceId: resultsSourceId(ref), ref, status: "completed", method, statistics,
    preparationCommitment: { version: "1.0.0", confirmationDigest: digest, sourceDigest: digest, snapshotDigest: digest },
    dataDictionary: {}, coverage: { inputRows: rows.length, processedRows: rows.length, unprocessedRows: 0 }, notes: [] });
  if (projection.method.id !== "welch-two-sample" || "ols" in projection.statistics || !projection.statistics.welch) throw Error("fixture_welch_missing");
  return projection as Extract<ResultsSourceProjection,{method:AnalysisMethodWelch}>;
}
const source = sourceFor([{group:"A",score:1},{group:"A",score:2},{group:"A",score:3},{group:"B",score:2},{group:"B",score:4},{group:"B",score:6},{group:"B",score:8}]);
const declared = { id: "welch-two-sample", tails: "two-sided", confidenceLevel: 0.95 };
function target(metric: string, value: number | null, unit: string, extra: Record<string, unknown> = {}): ReproductionTarget {
  const contrast = ["meanDifference", "standardError", "degreesOfFreedom", "tStatistic", "pTwoSided", "ci95Lower", "ci95Upper"].includes(metric);
  return { id: "target", kind: "numeric", source: {}, manualLocator: "Table 1", metric, definition: "Same synthetic variable", sample: "Same selected independent samples", reportedText: String(value), value, unit, precision: "Exact value asserted by author", requiredData: [], requiredCode: [], missing: [],
    reportedMethod: declared, reportedValueKind: "exact", mapping: { metric, group: contrast ? null : "A", ...(contrast ? { contrast: { referenceGroup: "A", comparisonGroup: "B" } } : {}), outputUnit: unit, scopeBasis: "Same data, variable and groups", conversion: null }, rule: { kind: "absolute", absolute: 1e-9, reason: "Synthetic fixture" }, ...extra } as unknown as ReproductionTarget;
}
function mapping(t: ReproductionTarget, change: Record<string, unknown>): ReproductionTarget {
  return { ...t, mapping: { ...t.mapping, ...change } } as ReproductionTarget;
}

describe("Welch paper reproduction contract", () => {
  it("maps group n, mean and sample SD separately from every ordered contrast result", () => {
    const w = source.statistics.welch;
    for (const [metric,value,unit] of [
      ["nonmissingRows",3,"records"], ["mean",2,"points"], ["sampleStandardDeviation",1,"points"],
      ["meanDifference",w.estimate,"points"], ["standardError",w.standardError,"points"], ["degreesOfFreedom",w.degreesOfFreedom,"dimensionless"],
      ["tStatistic",w.t,"dimensionless"], ["pTwoSided",w.pTwoSided,"dimensionless"], ["ci95Lower",w.ci95.lower,"points"], ["ci95Upper",w.ci95.upper,"points"],
    ] as const) {
      const actual = compareReproductionTarget(target(metric,value,unit),source);
      expect(actual, metric).toMatchObject({ actual: value, rawActual: value, judgment: "within_tolerance" });
    }
    expect(compareReproductionTarget(mapping(target("meanDifference",3,"points"),{ contrast:{ referenceGroup:"B",comparisonGroup:"A" } }),source).judgment).toBe("mapping_uncertain");
    expect(compareReproductionTarget(mapping(target("mean",2,"points"),{ group:null }),source).judgment).toBe("mapping_uncertain");
    expect(compareReproductionTarget(mapping(target("meanDifference",3,"points"),{ group:"A" }),source).judgment).toBe("mapping_uncertain");
  });
  it("keeps method, tails, confidence, count and physical units explicit", () => {
    const base = target("meanDifference",3,"points");
    expect(compareReproductionTarget({ ...base, reportedMethod: { ...declared, id: "other" } } as ReproductionTarget,source).judgment).toBe("scope_uncertain");
    expect(compareReproductionTarget({ ...base, reportedMethod: { ...declared, tails: "one-sided" } } as ReproductionTarget,source).judgment).toBe("scope_uncertain");
    expect(compareReproductionTarget({ ...base, reportedMethod: { ...declared, confidenceLevel: 0.9 } } as ReproductionTarget,source).judgment).toBe("scope_uncertain");
    expect(compareReproductionTarget(mapping(base,{ outputUnit:"kg" }),source).judgment).toBe("unit_uncertain");
    expect(compareReproductionTarget(target("degreesOfFreedom",source.statistics.welch.degreesOfFreedom,"points"),source).judgment).toBe("unit_uncertain");
    expect(compareReproductionTarget(target("nonmissingRows",3,"points"),source).judgment).toBe("unit_uncertain");
    expect(compareReproductionTarget(mapping({ ...base, unit:"other" },{ conversion:{ scale:2,offset:5,reason:"Invalid affine difference" } }),source).judgment).toBe("unit_uncertain");
    expect(compareReproductionTarget(mapping({ ...base, unit:"other", value:6 },{ conversion:{ scale:2,offset:0,reason:"Declared scale" } }),source)).toMatchObject({ actual:6, judgment:"within_tolerance" });
    const sd = target("sampleStandardDeviation",1,"points");
    expect(compareReproductionTarget(mapping({ ...sd, unit:"other" },{ conversion:{ scale:2,offset:5,reason:"Invalid affine SD" } }),source).judgment).toBe("unit_uncertain");
  });
  it("does not make a threshold or an unavailable result into an exact numerical target", () => {
    const threshold = target("pTwoSided",null,"dimensionless",{ reportedText:"p < 0.2", reportedValueKind:"threshold", rule:{ kind:"interval",lower:0,upper:0.2,lowerInclusive:true,upperInclusive:false,reason:"Published p threshold" } });
    expect(compareReproductionTarget(threshold,source)).toMatchObject({ judgment:"within_tolerance", absoluteDifference:null,relativeDifference:null });
    const misleading = { ...threshold, rule:{ kind:"interval",lower:0,upper:0.01,lowerInclusive:true,upperInclusive:false,reason:"Different threshold" } } as ReproductionTarget;
    expect(compareReproductionTarget(misleading,source).judgment).toBe("rule_unconfirmed");
    const empty = sourceFor([{group:"A",score:1},{group:"B",score:2},{group:"B",score:3}]);
    expect(compareReproductionTarget(target("meanDifference",0,"points"),empty)).toMatchObject({ judgment:"not_estimable",rawActual:null,undefinedReason:"insufficient_sample" });
    expect(compareReproductionTarget({ ...threshold, missing:["Paper table unavailable"] },source).judgment).toBe("missing_material");
    expect(compareReproductionTarget(target("meanDifference",3,"points"),null).judgment).toBe("failed_or_unknown");
    expect(compareReproductionTarget({ ...target("meanDifference",3,"points"), reportedValueKind:"rounded", precision:null },source).judgment).toBe("rule_unconfirmed");
  });
  it("rejects Welch metadata in historical contracts and strictly validates the new one", () => {
    const t = { ...target("meanDifference",3,"points"), source:null };
    const contract = { schemaVersion:"1.1.0",title:"Synthetic",dataOrigin:"synthetic_demo",dataOriginNote:"",targets:[t],workflow:null,patch:null,conditions:"",confirmed:true };
    expect(parseReproductionContract(contract)).toEqual(contract);
    expect(() => parseReproductionContract({ ...contract, schemaVersion:"1.0.0" })).toThrow();
    expect(() => parseReproductionContract({ ...contract, targets:[{ ...t, reportedMethod:{ ...declared, confidenceLevel:1.1 } }] })).toThrow();
    expect(() => parseReproductionContract({ ...contract, targets:[{ ...t, mapping:{ ...t.mapping, contrast:{ referenceGroup:"A",comparisonGroup:"A" } } }] })).toThrow();
    const descriptive = { schemaVersion:"1.0.0",id:"descriptive-statistics",version:"1.0.0",variables:{subject:"subject",group:"group",value:"score"},missing:"exclude_value_keep_record",duplicates:"keep_all",seed:0 };
    expect(() => parseReproductionContract({ ...contract, workflow:{ schemaVersion:"1.0.0",kind:"analysis",revision:1,config:{sourceKey:"artifact:revision:fragment",format:"json",backend:"isolated_python",method:descriptive,dataDictionary:{}} } })).toThrow();
  });
});

it("freezes the Welch preparation before a prospective run without executing or relabeling a post-hoc run", async () => {
  const rows = [{group:"A",score:1},{group:"A",score:2},{group:"A",score:3},{group:"B",score:2},{group:"B",score:4},{group:"B",score:6}];
  const f = await agentFixture(false, JSON.stringify(rows), "data.json");
  try {
    const material = f.scope.materials[0];
    if (!material) throw Error("fixture_material_missing");
    const preview = f.k.previewAnalysisPreparation({ artifactId:material.artifactId, revisionId:material.revisionId, format:"json", method },f.cap);
    if (!preview.confirmationDigest || !preview.preparedSnapshotDigest || !f.source.sourceRef) throw Error("missing_preparation");
    const workflow = { schemaVersion:"1.0.0",kind:"analysis",revision:1,config:{ sourceKey:`${material.artifactId}:${material.revisionId}:${material.fragmentIds[0]}`,format:"json",backend:"isolated_python",method,
      dataDictionary:{group:"Two explicitly selected independent synthetic groups"}, preparation:{ version:"1.0.0",confirmationDigest:preview.confirmationDigest,sourceDigest:preview.source.digest,snapshotDigest:preview.preparedSnapshotDigest } } };
    const contract = { schemaVersion:"1.1.0",title:"Synthetic",dataOrigin:"synthetic_demo",dataOriginNote:"",conditions:"",confirmed:true,workflow,patch:null,
      targets:[{ ...target("meanDifference",3,"points"),source:{ref:f.source.sourceRef,start:0,end:f.source.text.length,quote:f.source.text} }] };
    const service = new KernelReproduction(f.k.database,f.run.projectId);
    const before = f.runs.list().length;
    const saved = await service.save({requestId:"prospective-welch",parentId:null,contract});
    expect(saved.readiness.status).toBe("ready");
    const prepared = service.prefill({contractId:saved.id,generation:1});
    expect(f.runs.list()).toHaveLength(before);
    expect(prepared.workflow).toEqual(workflow);
    const run = f.runs.create({requestId:prepared.requestId,projectSessionId:"session",goal:prepared.goal,scope:{...f.scope,materials:prepared.materials,workflow:prepared.workflow,reproductionOrigin:prepared.reproductionOrigin,provider:LOCAL_ANALYSIS_PROVIDER,toolLimits:WORKFLOW_TOOL_LIMITS}});
    expect(f.runs.create({requestId:prepared.requestId,projectSessionId:"session",goal:prepared.goal,scope:{...f.scope,materials:prepared.materials,workflow:prepared.workflow,reproductionOrigin:prepared.reproductionOrigin,provider:LOCAL_ANALYSIS_PROVIDER,toolLimits:WORKFLOW_TOOL_LIMITS}}).id).toBe(run.id);
    expect(service.compare({contractId:saved.id,runId:run.id,timing:"prospective",sourceRef:null})).toMatchObject({ timing:"prospective",executionStatus:"draft",codeDigestKind:"candidate",counts:{compared:0} });
    expect(service.compare({contractId:saved.id,runId:run.id,timing:"post_hoc",sourceRef:null}).timing).toBe("post_hoc");
  } finally { await f.close(); }
});

it("keeps an adopted historical report readable when an unrelated pending candidate is damaged", async () => {
  const f = await agentFixture(false);
  try {
    if (!f.source.sourceRef) throw Error("fixture_source_missing");
    const legacy = { ...target("mean",3,"points") };
    delete legacy.reportedMethod;
    delete legacy.reportedValueKind;
    const contract = { schemaVersion:"1.0.0",title:"Historical synthetic report",dataOrigin:"synthetic_demo",dataOriginNote:"",conditions:"",confirmed:true,workflow:null,patch:null,
      targets:[{...legacy,source:{ref:f.source.sourceRef,start:0,end:f.source.text.length,quote:f.source.text}}] };
    const reproduction = new KernelReproduction(f.k.database,f.run.projectId);
    const saved = await reproduction.save({requestId:"adoption-isolation-contract",parentId:null,contract});
    const report = await reproduction.saveReport({requestId:"adoption-isolation-report",parentId:null,contractId:saved.id,runId:null,timing:"prospective",sourceRef:null,
      author:{summary:"Synthetic only",explanations:[],limitations:"No input",rerunConditions:"Explicit review"}});
    await f.k.paperReproduction("prepare",{reportId:report.id,reason:"Adopt the synthetic report"},f.cap);
    const reviewId = f.k.hostDraftStatus("reproduction",`reproduction:${report.id}`)?.reviewId;
    if (!reviewId) throw Error("fixture_review_missing");
    const review = f.k.readReview(reviewId,f.cap).review, effect = review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("fixture_effect_missing");
    f.k.commitEffect(review.id,review.version,effect.previewHash,effect.authorityCommandId,f.cap);
    const adopted = reproduction.reportView({reportId:report.id});
    expect(adopted.adoption).not.toBeNull();
    const unrelated = await f.k.intakeMaterial({requestId:"unrelated-pending",name:"unrelated.txt",mode:"text",text:"Unrelated synthetic pending source"},f.cap);
    await writeFile(join(dirname(f.k.database.path),"materials","blobs",unrelated.material.parsed.digest),"corrupt synthetic source");
    expect(reproduction.reportView({reportId:report.id})).toMatchObject({verified:true,adoption:adopted.adoption,markdown:adopted.markdown});
  } finally { await f.close(); }
});

it.runIf(process.platform === "win32" || process.platform === "linux")("records an isolation refusal or compares an actual isolated output without rerunning a rule revision", async () => {
  const oldTemp = process.env.TEMP, oldTmp = process.env.TMP;
  process.env.TEMP = resolve(".tmp/windows-execution/tmp"); process.env.TMP = process.env.TEMP;
  configureWindowsAnalysisRuntime(resolve(".tmp/windows-execution"));
  const rows = [{group:"A",score:1},{group:"A",score:2},{group:"A",score:3},{group:"B",score:2},{group:"B",score:4},{group:"B",score:6}];
  const f = await agentFixture(false, JSON.stringify(rows), "data.json");
  const jobs = new AnalysisJobService(f.runs);
  try {
    const input = f.scope.materials[0];
    if (!input || !f.source.sourceRef) throw Error("fixture_material_missing");
    const preparation = f.k.previewAnalysisPreparation({ artifactId:input.artifactId, revisionId:input.revisionId, format:"json", method },f.cap);
    if (!preparation.confirmationDigest || !preparation.preparedSnapshotDigest) throw Error("fixture_preparation_missing");
    const workflow = { schemaVersion:"1.0.0",kind:"analysis",revision:1,config:{ sourceKey:`${input.artifactId}:${input.revisionId}:${input.fragmentIds[0]}`,format:"json",backend:"isolated_python",method,
      dataDictionary:{group:"Two independent synthetic groups"},preparation:{version:"1.0.0",confirmationDigest:preparation.confirmationDigest,sourceDigest:preparation.source.digest,snapshotDigest:preparation.preparedSnapshotDigest} } };
    const paperSource = {ref:f.source.sourceRef,start:0,end:f.source.text.length,quote:f.source.text};
    const base = target("meanDifference",2,"points");
    const contract = { schemaVersion:"1.1.0",title:"Synthetic isolated comparison",dataOrigin:"synthetic_demo",dataOriginNote:"Synthetic only",conditions:"Two-sided Welch",confirmed:true,workflow,patch:null,
      targets:[{...base,id:"within",source:paperSource},{...base,id:"different",value:10,source:paperSource},{...base,id:"missing",source:paperSource,missing:["Paper detail missing"]}] };
    const reproduction = new KernelReproduction(f.k.database,f.run.projectId);
    const saved = await reproduction.save({requestId:"isolated-contract",parentId:null,contract});
    const prepared = reproduction.prefill({contractId:saved.id,generation:1});
    const run = f.runs.create({requestId:prepared.requestId,projectSessionId:"isolated-reproduction",goal:prepared.goal,scope:{...f.scope,materials:prepared.materials,workflow:prepared.workflow,reproductionOrigin:prepared.reproductionOrigin,provider:LOCAL_ANALYSIS_PROVIDER,toolLimits:WORKFLOW_TOOL_LIMITS}});
    f.runs.approve(run.id,run.revision,"synthetic-user");
    jobs.start(run.id);
    const done = await jobs.wait(run.id);
    expect(done.run.status,JSON.stringify(done)).toBe("completed");
    const real = f.k.resultsSources({},f.cap).sources.find(item => item.ref.runId === run.id);
    if (!real) {
      const job = f.runs.repository.records(run.id,"attempt").find(item => (item.payload.input as {name?:string} | null)?.name === "analysis_job");
      const observation = job?.payload.result as {manifest?:{status?:string};outcome?:{reason?:string}} | undefined;
      expect(observation?.manifest?.status).toBe("not_executed");
      const reason = observation?.outcome?.reason;
      expect(typeof reason).toBe("string");
      expect(reason?.length).toBeGreaterThan(0);
      expect(reproduction.compare({contractId:saved.id,runId:run.id,timing:"prospective",sourceRef:null})).toMatchObject({executionStatus:"not_executed",executionError:reason,counts:{compared:0}});
      return;
    }
    const initial = reproduction.compare({contractId:saved.id,runId:run.id,timing:"prospective",sourceRef:real.ref});
    expect(initial.rows.map(item=>item.judgment)).toEqual(["within_tolerance","outside_tolerance","missing_material"]);
    expect(initial).toMatchObject({ codeDigestKind:"executed" });
    expect(initial.rows[0]).toMatchObject({rawActual:2,binding:{contrast:{referenceGroup:"A",comparisonGroup:"B"}}});
    expect(() => reproduction.compare({contractId:saved.id,runId:run.id,timing:"prospective",sourceRef:{...real.ref,runId:"other"}})).toThrow();
    const report = await reproduction.saveReport({requestId:"isolated-report",parentId:null,contractId:saved.id,runId:run.id,timing:"prospective",sourceRef:real.ref,
      author:{summary:"Synthetic result; interpretation not established",explanations:[],limitations:"Synthetic",rerunConditions:"Explicit user request only"}});
    expect(report.verified).toBe(true);
    expect(report.markdown).toContain("B − A");
    expect(report.markdown).toContain("missing_material");
    await f.k.paperReproduction("prepare",{reportId:report.id,reason:"Adopt the reviewed synthetic report"},f.cap);
    const reviewId = f.k.hostDraftStatus("reproduction",`reproduction:${report.id}`)?.reviewId;
    if (!reviewId) throw Error("fixture_review_missing");
    const review = f.k.readReview(reviewId,f.cap).review, effect = review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("fixture_effect_missing");
    f.k.commitEffect(review.id,review.version,effect.previewHash,effect.authorityCommandId,f.cap);
    expect(reproduction.export({reportId:report.id,includeReproduction:false}).files[0]?.text).toBe(report.markdown);
    const changed = await reproduction.save({requestId:"rule-change",parentId:saved.id,contract:{...contract,targets:[{...contract.targets[0],rule:{kind:"absolute",absolute:1,reason:"Changed author tolerance"}},...contract.targets.slice(1)]}});
    expect(() => reproduction.compare({contractId:changed.id,runId:run.id,timing:"prospective",sourceRef:real.ref})).toThrow("relation_mismatch");
    const count = f.runs.list().length;
    expect(reproduction.compare({contractId:changed.id,runId:run.id,timing:"post_hoc",sourceRef:real.ref})).toMatchObject({timing:"post_hoc",sourceRef:real.ref,counts:{compared:2}});
    expect(f.runs.list()).toHaveLength(count);
    expect(reproduction.reportView({reportId:report.id}).verified).toBe(true);
  } finally {
    await jobs.quiesce(); await f.close(); configureWindowsAnalysisRuntime(undefined);
    if (oldTemp === undefined) delete process.env.TEMP; else process.env.TEMP = oldTemp;
    if (oldTmp === undefined) delete process.env.TMP; else process.env.TMP = oldTmp;
  }
},120000);
