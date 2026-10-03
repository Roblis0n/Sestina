import {describe,it,expect} from "vitest";
import {parseAgentScope,isAgentScopeSubset,AGENT_TOOL_LIMITS,AGENT_DEFAULT_BUDGET,parseWorkflowInput,kernelBytesHash} from "@sestina/research";
const host = {schemaVersion:"1.0.0",product:"pi-cli",version:"0.84.4",mode:"supervised_host",executableDigest:"a".repeat(64),configDigest:"b".repeat(64),credentialScope:"isolated_host_owned",retention:"host_managed_unknown"};
const scope = {materials:[],tools:["read_source","save_candidate","submit_opinion"],provider:{endpoint:"http://127.0.0.1:1/v1/chat/completions",model:"external-host",configGeneration:1,credentialBinding:"none",locality:"external",maxOutputTokens:4096,timeoutMs:30000},toolLimits:AGENT_TOOL_LIMITS,candidateRootHandle:"managed-candidates",budget:{...AGENT_DEFAULT_BUDGET},validUntil:"2030-01-01T00:00:00.000Z"};
const method={schemaVersion:"1.0.0",id:"descriptive-statistics",version:"1.0.0",variables:{subject:"id",group:"group",value:"value"},missing:"exclude_value_keep_record",duplicates:"keep_all",seed:1};
describe("Linux continuation strict additive contracts",()=>{
 it("accepts exact external host but old grants never authorize it",()=>{
  const old=parseAgentScope(scope), next=parseAgentScope({...scope,host});
  expect(next).toHaveProperty("host",host);expect(isAgentScopeSubset(next,old)).toBe(false);expect(isAgentScopeSubset(next,next)).toBe(true);
  for(const changed of [{version:"9.0.0"},{configDigest:"c".repeat(64)},{product:"claude-code-cli"}])expect(isAgentScopeSubset(parseAgentScope({...scope,host:{...host,...changed}}),next)).toBe(false);
 });
 it("rejects unverified modes, unknown identities and executable path injection",()=>{
  for(const bad of [{...host,mode:"managed"},{...host,product:"chatgpt-desktop"},{...host,executable:"/etc/passwd"},{...host,configDigest:"bad"}])expect(()=>parseAgentScope({...scope,host:bad})).toThrow();
 });
 it("binds isolated code bytes and disallows code on legacy fixed backend",()=>{
  const source="print('synthetic')\n",execution={kind:"python",source,expectedArtifacts:["result.txt"],digest:kernelBytesHash(source)};
  const config={sourceKey:"artifact:revision:fragment-1",format:"json",method,backend:"isolated_python",dataDictionary:{},execution};
  const input={schemaVersion:"1.0.0",kind:"analysis",revision:1,config};
  expect(parseWorkflowInput(input).config.execution).toEqual(execution);
  expect(()=>parseWorkflowInput({...input,config:{...config,execution:{...execution,digest:"0".repeat(64)}}})).toThrow();
  expect(()=>parseWorkflowInput({...input,config:{...config,backend:"trusted_statistics"}})).toThrow();
 });
});
