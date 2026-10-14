import {afterEach,describe,it,expect,vi} from "vitest";
import {KernelApplicationApi,HostRegistry,type HostRunIdentity} from "@sestina/application";
import {kernelHash,type AgentRun} from "@sestina/core";
import {agentFixture} from "./agent-fixture.js";
afterEach(()=>vi.restoreAllMocks());
describe("Research Room application Host selection routing (synthetic ports)",()=>{
 it("keeps the same managed candidate ID scoped to its run when importing Review drafts",async()=>{
  const f=await agentFixture(),candidateId=`candidate:tool:${"a".repeat(64)}`,runIds:string[]=[],api=new KernelApplicationApi({});let legacyReviewId:string|undefined;
  try{
   for(const [index,text] of ["SYNTHETIC candidate from first run.","SYNTHETIC candidate from second run."].entries()){
    const run=f.runs.create({requestId:`review-identity-${index}`,projectSessionId:"synthetic-review-identity",goal:`SYNTHETIC review identity run ${index}`,scope:f.scope});
    f.runs.approve(run.id,run.revision,"synthetic-user");
    const fence=f.runs.claim(run.id,"review-identity-fixture");
    const candidate=f.runs.candidate(fence,candidateId,{name:"same-id.md",text,rootHandle:f.scope.candidateRootHandle,opinion:{verdict:"insufficient_evidence",publicReason:"Synthetic routing regression."}},[f.source.sourceRef]);
    if(index===0){
     const legacyEnvelope={schemaVersion:"1.0.0",projectId:f.k.projectId,suggestion:text,source:{kind:"host",hostId:f.runs.candidateHostId(run.id,candidate.id),invocationId:candidate.id},createdAt:candidate.createdAt};
     legacyReviewId=f.k.importReviewEnvelope({...legacyEnvelope,envelopeHash:kernelHash(legacyEnvelope)},`agent:${run.id}`).id;
    }
    runIds.push(run.id);
   }
   f.k.close();
   await api.open({projectPath:f.root});
   const command=(action:string,input:Record<string,unknown>,confirmed=false)=>api.execute({projectId:api.status().projectId,action,input,...(confirmed?{confirmed:true}:{})});
   const reviews:{id:string;suggestion:string;status:string}[]=[];
   for(const [index,text] of ["SYNTHETIC candidate from first run.","SYNTHETIC candidate from second run."].entries()){
    const review=await command("agent_review",{runId:runIds[index],candidateId}) as typeof reviews[number];
    expect(review.status).toBe("draft");expect(review.suggestion).toBe(text);
    const repeated=await command("agent_review",{runId:runIds[index],candidateId}) as typeof reviews[number];
    expect(repeated.id).toBe(review.id);
    reviews.push(review);
   }
   const [firstReview,secondReview]=reviews;
   if(!firstReview||!secondReview)throw new Error("Expected both synthetic Review drafts.");
   expect(firstReview.id).toBe(legacyReviewId);
   expect(firstReview.id).not.toBe(secondReview.id);
   expect(reviews.map(review=>review.suggestion)).toEqual(["SYNTHETIC candidate from first run.","SYNTHETIC candidate from second run."]);
   expect(reviews.every(review=>review.status==="draft")).toBe(true);
  }finally{await api.quiesce();api.close();f.k.close();await f.close();}
 });
 it.each(["codex-cli","antigravity","pi-cli","claude-code-cli","grok-build"] as const)("%s creates, approves, dispatches and reviews its own candidate without a Provider",async product=>{
  const f=await agentFixture();f.k.close();const api=new KernelApplicationApi({});
  const identity:HostRunIdentity={schemaVersion:"1.0.0",product,version:({"codex-cli":"0.159.0-alpha.7",antigravity:"1.2.11","pi-cli":"0.99.1","claude-code-cli":"2.1.285","grok-build":"1.0.44"})[product],mode:"supervised_host",executableDigest:"a".repeat(64),configDigest:"b".repeat(64),credentialScope:"isolated_host_owned",retention:"host_managed_unknown"};
  const selection=vi.spyOn(HostRegistry.prototype,"selection").mockResolvedValue(identity);
  vi.spyOn(HostRegistry.prototype,"assertSelection").mockResolvedValue();let sends=0;
  vi.spyOn(HostRegistry.prototype,"createRunConnection").mockImplementation(async expected=>({identity:expected,cancel:()=>({status:"requested"}),dispose:async()=>{},async start(prompt,before,sent){before();sent();sends++;const input=JSON.parse(prompt) as {fragments:{sourceKey:string}[]};return {status:"completed",sessionId:`synthetic-${product}`,usage:[],text:JSON.stringify({schemaVersion:"1.0.0",candidates:[{name:"routed.md",text:"SYNTHETIC: observed correlation does not establish causation.",sources:[input.fragments[0]!.sourceKey],opinion:{verdict:"insufficient_evidence",publicReason:"Observational evidence only."}}]})};}}));
  try {
   await api.open({projectPath:f.root});const command=(action:string,input:Record<string,unknown>,confirmed=false)=>api.execute({projectId:api.status().projectId,action,input,...(confirmed?{confirmed:true}:{})});
   const run=await command("agent_create",{requestId:`route-${product}`,goal:"SYNTHETIC route test",materials:f.scope.materials,budget:f.scope.budget,validUntil:f.scope.validUntil,hostProduct:product}) as AgentRun;
   expect(selection).toHaveBeenCalledWith(product);expect(run.scope.host).toEqual(identity);
   await expect(command("agent_approve",{runId:run.id,expectedRevision:run.revision})).rejects.toThrow("authority_required");
   await command("agent_approve",{runId:run.id,expectedRevision:run.revision},true);
   await command("agent_start",{runId:run.id});
   let read: {run:AgentRun;records:{id:string;kind:string;payload:Record<string,unknown>}[]} | undefined;
   for(let i=0;i<300;i++){read=await command("agent_read",{runId:run.id}) as typeof read;if(read && !["ready","running"].includes(read.run.status))break;await new Promise(r=>setTimeout(r,10));}
   expect(read?.run.status,read?.run.lastError??"").toBe("completed");expect(sends).toBe(1);
   const candidate=read!.records.find(r=>r.kind==="candidate"&&r.payload.name==="routed.md");expect(candidate).toBeDefined();
   const review=await command("agent_review",{runId:run.id,candidateId:candidate!.id}) as {status:string;source?:unknown};expect(review.status).not.toBe("committed");
   await api.quiesce();api.close();await api.open({projectPath:f.root});expect(sends).toBe(1);
  } finally {await api.quiesce();api.close();await f.close();}
 });
});
