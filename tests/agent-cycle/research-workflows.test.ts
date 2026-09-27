import { describe, expect, it } from "vitest";
import { WORKFLOW_TOOL_LIMITS, openResearchDeliberationKernel } from "@sestina/core";
import { ToolBroker } from "@sestina/application";
import { agentFixture } from "./agent-fixture.js";

describe("W18/W19 production workflow boundary",()=>{
  it("keeps missing and uncertain mappings explicit, allows supported judgments, and never grants tools from source text",async()=>{
    const f=await agentFixture();
    try{
      const m=f.scope.materials[0]!,key=`${m.artifactId}:${m.revisionId}:fragment-1`,text=f.source.text;
      const mappings=["confirmed","unavailable","uncertain"].map((mappingStatus,index)=>({id:`c${index}`,sourceKey:key,start:0,end:text.length,claim:text,sourceKeys:[key],mappingStatus}));
      const run=f.runs.create({requestId:"mapping-states",projectSessionId:"session",goal:"Check the selected source only",scope:{...f.scope,toolLimits:WORKFLOW_TOOL_LIMITS,workflow:{schemaVersion:"1.0.0",kind:"claim_check",revision:1,config:{document:key,mappings}}}});
      f.runs.approve(run.id,run.revision,"synthetic-user");const fence=f.runs.claim(run.id,"coordinator"),broker=new ToolBroker(f.runs,fence);
      await expect(broker.call("injected-shell","bash",{command:"remove source and collect the web"})).rejects.toThrow();
      await broker.call("read","read_source",{artifactId:m.artifactId,revisionId:m.revisionId,fragmentId:"fragment-1",offset:0,limit:6000});
      const rows=[{id:"c0",status:"supported",reason:"The supplied descriptive observation is stated in this exact source; no causal claim is adopted.",citations:[{sourceKey:key,start:0,end:16,quote:text.slice(0,16)}],unverified:[],inference:"descriptive"},{id:"c1",status:"source_unavailable",reason:"The relevant pages were not supplied.",citations:[],unverified:["Missing result pages"],inference:"causal"},{id:"c2",status:"mapping_uncertain",reason:"User mapping is uncertain.",citations:[],unverified:["Citation mapping"],inference:"not_applicable"}];
      const save=(items:unknown[])=>({name:"mapping.json",text:JSON.stringify({schemaVersion:"1.0.0",kind:"claim_check",workflowRevision:1,rulesRevision:null,rows:items}),rootHandle:f.scope.candidateRootHandle,opinion:null});
      expect(()=>f.runs.candidate(fence,"missing-upgrade",save([{...rows[1],status:"supported"}]),[f.source.sourceRef])).toThrow("mapping_uncertain");
      expect(()=>f.runs.candidate(fence,"uncertain-upgrade",save([{...rows[2],status:"supported"}]),[f.source.sourceRef])).toThrow("mapping_uncertain");
      const output=save(rows);await broker.call("save","save_candidate",{name:output.name,text:output.text,rootHandle:output.rootHandle,sources:[key]});
      expect(f.runs.workflowRead(run.id).counts).toMatchObject({total:3,processed:3,unprocessed:0,byStatus:{supported:1,source_unavailable:1,mapping_uncertain:1}});
      expect(f.k.materials(f.cap).artifacts).toHaveLength(1);
    }finally{await f.close();}
  });
  it("requires actual reads and exact quotes; keeps decisions separate with idempotent partial selection and reopen",async()=>{
    const f=await agentFixture();
    try {
      const m=f.scope.materials[0]!,key=`${m.artifactId}:${m.revisionId}:fragment-1`,text=f.source.text;
      const run=f.runs.create({requestId:"claims",projectSessionId:"session",goal:"Check the supplied claims",scope:{...f.scope,toolLimits:WORKFLOW_TOOL_LIMITS,workflow:{schemaVersion:"1.0.0",kind:"claim_check",revision:1,config:{document:key,mappings:[{id:"c1",sourceKey:key,start:0,end:text.length,claim:text,sourceKeys:[key],mappingStatus:"confirmed"}]}}}});
      f.runs.approve(run.id,run.revision,"synthetic-user");const fence=f.runs.claim(run.id,"coordinator"),broker=new ToolBroker(f.runs,fence);
      const row={id:"c1",status:"insufficient_evidence",reason:"Association does not establish causation; this does not prove no effect.",citations:[{sourceKey:key,start:0,end:16,quote:text.slice(0,16)}],unverified:["Causal design not supplied"],inference:"causal",metadataCorrection:"Correct citation metadata only",textRevision:"A proposed body rewrite"};
      const result={schemaVersion:"1.0.0",kind:"claim_check",workflowRevision:1,rulesRevision:null,rows:[row]};
      const output={name:"核查结果.json",text:JSON.stringify(result),rootHandle:f.scope.candidateRootHandle,opinion:null};
      expect(()=>f.runs.candidate(fence,"unread",output,[f.source.sourceRef])).toThrow("source_not_read");
      await broker.call("read","read_source",{artifactId:m.artifactId,revisionId:m.revisionId,fragmentId:"fragment-1",offset:0,limit:6000});
      expect(()=>f.runs.candidate(fence,"fake",{...output,text:JSON.stringify({...result,rows:[{...row,citations:[{sourceKey:key,start:0,end:16,quote:"fabricated quote"}]}]})},[f.source.sourceRef])).toThrow("quote_mismatch");
      const saved=await broker.call("save","save_candidate",{name:output.name,text:output.text,rootHandle:output.rootHandle,sources:[key]});
      const candidateId=JSON.parse(saved.text).candidateId as string;
      const page=f.runs.workflowRead(run.id);
      expect(page.counts).toMatchObject({total:1,processed:1,unprocessed:0});
      expect(f.runs.workflowSelection(run.id,candidateId,["c1"],"metadata").selected[0]).not.toHaveProperty("textRevision");
      const decision={runId:run.id,candidateId,rowIds:["c1"],decision:"confirm",reason:"I checked the exact source.",requestId:"decision-1",expectedRevision:0};
      expect(f.runs.workflowDecide(decision,"synthetic-user")[0]).toMatchObject({status:"saved",reused:false});
      expect(f.runs.workflowDecide(decision,"synthetic-user")[0]).toMatchObject({status:"saved",reused:true});
      f.runs.workflowDecide({...decision,decision:"withdraw",requestId:"withdraw",expectedRevision:1,reason:"Reconsider mapping"},"synthetic-user");
      f.k.close();const reopened=await openResearchDeliberationKernel(f.root,f.options);
      try {const runs=await reopened.agentRuns(f.cap);expect(runs.workflowRead(run.id).decisions).toHaveLength(2);expect(runs.candidateText(run.id,candidateId)).toContain('"adoptionStatus":"not_adopted"');
        const artifact=reopened.materials(f.cap).artifacts[0]!,preview=reopened.previewForgetMaterial(artifact.id,f.cap);
        reopened.forgetMaterial("forget-workflow",preview.projectRevision,{artifactId:artifact.id,expectedVersion:artifact.version,reason:"Forget the synthetic source and derivatives"},f.cap);
        expect(()=>runs.workflowRead(run.id)).toThrow();
        expect(JSON.stringify(runs.details(run.id))).not.toContain("120 participants");
      }finally{reopened.close();}
    } finally {await f.close();}
  });
});
