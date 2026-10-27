import { expect, it } from "vitest";
import { KernelReproduction, parseManuscriptMarkdown } from "@sestina/core";
import { agentFixture } from "./agent-fixture.js";

it("creates an explicitly versioned readable Welch report while retaining historical bytes and complete exported evidence", async () => {
  const f = await agentFixture(false);
  try {
    if (!f.source.sourceRef) throw Error("fixture_source_missing");
    const service = new KernelReproduction(f.k.database, f.run.projectId);
    const paper = { ref:f.source.sourceRef, start:0, end:f.source.text.length, quote:f.source.text };
    const target = { id:"difference", kind:"numeric", source:paper, manualLocator:"Table 1 / row 2", metric:"Ordered difference",
      definition:"Synthetic score difference", sample:"Independent synthetic samples", reportedText:"99", value:99, unit:"points", precision:"Original display precision unknown",
      reportedMethod:{id:"welch-two-sample",tails:"two-sided",confidenceLevel:0.95}, reportedValueKind:"rounded",
      requiredData:["synthetic data"],requiredCode:[],missing:[],mapping:{ metric:"meanDifference",group:null,contrast:{referenceGroup:"A long reference group",comparisonGroup:"B long comparison group"}, outputUnit:"points",scopeBasis:"Same groups",conversion:null },
      rule:{kind:"absolute",absolute:0.1,reason:"Author's declared tolerance"} };
    const contract = { schemaVersion:"1.1.0",title:"Synthetic paper",dataOrigin:"synthetic_demo",dataOriginNote:"Synthetic only",conditions:"Independent groups",confirmed:true,workflow:null,patch:null,
      targets:[target,{...target,id:"missing",reportedText:"Not reported",value:null,missing:["Original table unavailable"],reportedValueKind:"unknown"},
        {...target,id:"threshold",reportedText:"p < 0.05",value:null,unit:"dimensionless",reportedValueKind:"threshold",mapping:{...target.mapping,metric:"pTwoSided",outputUnit:"dimensionless"},rule:{kind:"interval",lower:0,upper:0.05,lowerInclusive:true,upperInclusive:false,reason:"Reported threshold"}}] };
    const saved = await service.save({requestId:"readable-contract",parentId:null,contract});
    const input = { parentId:null,contractId:saved.id,runId:null,timing:"prospective",sourceRef:null,
      author:{summary:"Author interpretation pending",explanations:[],limitations:"No data",rerunConditions:"Data and explicit authorization required"} };
    const report = await service.saveReport({requestId:"readable-report",...input});
    expect(report.value.presentationVersion).toBe("welch-readable/1");
    expect(report.markdown).toContain("99");
    expect(report.markdown).toContain("Original table unavailable");
    expect(report.markdown).toContain("B long comparison group − A long reference group");
    expect(report.markdown).toContain("Author's declared tolerance");
    expect(report.markdown).toContain("Author interpretation pending");
    expect(report.markdown).toContain("not_started");
    expect(report.markdown).not.toContain("```json");
    const parsed = parseManuscriptMarkdown(report.markdown);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.nodes.filter(node=>node.type === "table").length).toBeGreaterThan(0);
    expect(parsed.nodes.filter(node=>node.type === "table").every(node=>node.header.length === 2)).toBe(true);
    expect(parsed.nodes.some(node=>node.type === "unsupported")).toBe(false);
    expect(JSON.stringify(parsed.nodes)).toContain("p < 0.05");
    await f.k.paperReproduction("prepare",{reportId:report.id,reason:"Adopt the synthetic report"},f.cap);
    const reviewId = f.k.hostDraftStatus("reproduction",`reproduction:${report.id}`)?.reviewId;
    if (!reviewId) throw Error("fixture_review_missing");
    const review = f.k.readReview(reviewId,f.cap).review, effect = review.effectDraft;
    if (!effect?.authorityCommandId) throw Error("fixture_effect_missing");
    f.k.commitEffect(review.id,review.version,effect.previewHash,effect.authorityCommandId,f.cap);
    const exported = service.export({reportId:report.id,includeReproduction:false});
    const manifestFile = exported.files.find(file=>file.name === "目标与比较清单.json");
    if (!manifestFile) throw Error("manifest_missing");
    const manifest = JSON.parse(manifestFile.text) as {contract:{contract:unknown};report:typeof report.value};
    expect(manifest.contract.contract).toEqual(saved.contract);
    expect(manifest.report.comparison).toEqual(report.value.comparison);
    expect(manifest.report.presentationVersion).toBe("welch-readable/1");
    const historical = {...report.value};
    delete historical.presentationVersion;
    const previous = await service.materials.intake({requestId:"reproduction:report:historical-report",name:"reproduction-comparison.json",mode:"text",text:JSON.stringify(historical),derivedFromCandidateIds:[saved.id]});
    const old = service.reportView({reportId:previous.id});
    expect(old.verified).toBe(true);
    expect(old.value.presentationVersion).toBeUndefined();
    expect(old.markdown).toContain("| 项目 ID | 目标 / Target |");
    expect(old.markdown).toContain("```json");
    expect((await service.saveReport({requestId:"historical-report",...input})).id).toBe(previous.id);
    expect(service.reportView({reportId:previous.id}).markdown).toBe(old.markdown);
    const forged = await service.materials.intake({requestId:"reproduction:report:unknown-presentation",name:"unknown.json",mode:"text",text:JSON.stringify({...historical,presentationVersion:"unexpected"}),derivedFromCandidateIds:[saved.id]});
    expect(() => service.reportView({reportId:forged.id})).toThrow();
  } finally { await f.close(); }
});
