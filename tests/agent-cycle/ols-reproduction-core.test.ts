import { expect, it } from "vitest";
import { KernelReproduction, WORKFLOW_TOOL_LIMITS } from "@sestina/core";
import { LOCAL_ANALYSIS_PROVIDER } from "@sestina/application";
import { kernelBytesHash, approvedAnalysisCode, parseAnalysisMethod } from "@sestina/research";
import { reproductionOlsFixture, reproductionOlsMethod } from "./ols-reproduction-fixture.js";
import { KernelMaterials } from "../../packages/core/src/kernel-materials.js";
import { decodeReproductionReport } from "../../apps/research-room/client/src/api/reproduction-dto.js";

it("freezes OLS method, preparation and terms before a Run and requires its actual origin for prospective comparison", async () => {
  const f = await reproductionOlsFixture();
  try {
    const service = new KernelReproduction(f.k.database, f.run.projectId), before = f.runs.list().length;
    const saved = await service.save({ requestId: "ols-contract", parentId: null, contract: f.contract });
    expect(saved.readiness.status).toBe("ready");
    const prepared = service.prefill({ contractId: saved.id, generation: 1 });
    expect(f.runs.list()).toHaveLength(before);
    const run = f.runs.create({ requestId: prepared.requestId, projectSessionId: "synthetic-reproduction", goal: prepared.goal, scope: { ...f.scope, materials: prepared.materials, workflow: prepared.workflow, reproductionOrigin: prepared.reproductionOrigin, provider: LOCAL_ANALYSIS_PROVIDER, toolLimits: WORKFLOW_TOOL_LIMITS } });
    expect(service.compare({ contractId: saved.id, runId: run.id, timing: "prospective", sourceRef: null })).toMatchObject({ executionStatus: "draft", timing: "prospective", counts: { compared: 0 }, codeDigestKind: "candidate", codeDigest: kernelBytesHash(approvedAnalysisCode(parseAnalysisMethod(reproductionOlsMethod))) });
    const revision = await service.save({ requestId: "ols-rule-change", parentId: saved.id, contract: { ...f.contract, conditions: "Changed after the original contract" } });
    expect(() => service.compare({ contractId: revision.id, runId: run.id, timing: "prospective", sourceRef: null })).toThrow();
    expect(service.compare({ contractId: revision.id, runId: run.id, timing: "post_hoc", sourceRef: null }).timing).toBe("post_hoc");
    expect(f.runs.list()).toHaveLength(before + 1);
    expect(service.list()).toHaveProperty("olsSources");
    f.runs.stop(run.id,"cancel");
    f.runs.finishStop(run.id);
    expect(service.compare({contractId:saved.id,runId:run.id,timing:"prospective",sourceRef:null})).toMatchObject({executionStatus:"cancelled",rows:[{valueStatus:"cancelled"},{valueStatus:"cancelled"},{valueStatus:"cancelled"}]});
  } finally { await f.close(); }
});

it("renders readable OLS state labels without changing the original OLS report presentation",async()=>{
  const f=await reproductionOlsFixture();
  try {
    const service=new KernelReproduction(f.k.database,f.k.projectId);
    const contract=await service.save({requestId:"readable-ols-contract",parentId:null,contract:f.contract});
    const input={parentId:null,contractId:contract.id,runId:null,timing:"prospective",sourceRef:null,author:{summary:"Synthetic technical acceptance",explanations:[],limitations:"Paper sample unproven",rerunConditions:"Explicit approval"}};
    const report=await service.saveReport({...input,requestId:"readable-ols-report"});
    expect(report.value.presentationVersion).toBe("ols-readable/2");
    expect(()=>decodeReproductionReport(report)).not.toThrow();
    expect(report.markdown).toContain("名称 / name: y");
    expect(report.markdown).toContain("未执行 / Not executed");
    expect(report.markdown).not.toContain('{"identity":');
    expect(report.markdown).not.toContain('{"name":');
    expect(report.markdown).not.toContain("scope_uncertain");
    const legacy=await new KernelMaterials(f.k.database,f.k.projectId).intake({requestId:"reproduction:report:historical-ols-readable",name:"legacy-ols.json",mode:"text",text:JSON.stringify({...report.value,presentationVersion:"ols-readable/1"}),derivedFromCandidateIds:[contract.id]});
    const original=service.reportView({reportId:legacy.id});
    expect(original.markdown).toContain('{"identity":');
    expect(original.verified).toBe(true);
    expect(await service.saveReport({...input,requestId:"historical-ols-readable"})).toMatchObject({id:legacy.id,markdown:original.markdown});
    await service.saveReport({...input,parentId:report.id,requestId:"readable-ols-report-next"});
    expect(service.reportView({reportId:legacy.id})).toMatchObject({verified:true,markdown:original.markdown});
  }finally{await f.close();}
});
