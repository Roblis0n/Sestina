import {describe,expect,it} from "vitest";
import type {AgentRunDto} from "../client/src/api/agent-dto.js";
import type {OlsCommonSamplePreviewDto} from "../client/src/api/workflow-dto.js";
import {commonSampleCreationSource, olsConfigurationChoiceState} from "../client/src/components/product/ols-comparison-ui-model.js";

const left={id:"ols-hc3",variables:{outcome:"y",predictors:["x"]},preparation:{missingMarkers:{y:[],x:[]}}};
const right={id:"ols-hc3",variables:{outcome:"y",predictors:["x","z"]},preparation:{missingMarkers:{y:[],x:[],z:[]}}};
const agreement={origins:[{kind:"configuration",runId:"left-original"},{kind:"configuration",runId:"right-original"}]};
const common={agreementDigest:"pair",source:{artifactId:"artifact",revisionId:"rev",digest:"digest",format:"csv"},methods:[left,right],commitments:[{version:"2.0.0",commonSample:{side:0,agreementDigest:"pair",agreement}},{version:"2.0.0",commonSample:{side:1,agreementDigest:"pair",agreement}}]} as unknown as OlsCommonSamplePreviewDto;
function run(id:string,side:0|1,kind:"original"|"common",status="paused"):AgentRunDto {
  return {id,status,lastError:status==="paused"?"failed":null,scope:{materials:[{artifactId:"artifact",revisionId:"rev",contentHash:"digest"}],workflow:{kind:"analysis",config:{sourceKey:"artifact:rev:fragment",format:"csv",method:side===0?left:right,dataDictionary:{owner:id},preparation:kind==="original"?{version:"1.0.0"}:common.commitments[side]}}}} as unknown as AgentRunDto;
}

describe("restore one common-sample column",()=>{
  it("only offers draft configurations for new pairings, while exposing a previously frozen configuration for recovery",()=>{
    expect(olsConfigurationChoiceState({status:"draft"},false)).toBe("unexecuted");
    for (const status of ["ready","running","pause_requested","paused","cancel_requested","cancelled","failed","uncertain","completed","awaiting_user"])
      expect(olsConfigurationChoiceState({status},false)).toBe("unavailable");
    expect(olsConfigurationChoiceState({status:"completed"},true)).toBe("frozen_origin");
    expect(olsConfigurationChoiceState({status:"failed"},true)).toBe("frozen_origin");
  });
  it("requires an explicit matching original if that side has never been created",()=>{
    const original=run("right-original",1,"original"),wrong=structuredClone(original);
    if(wrong.scope.workflow?.kind!=="analysis")throw Error("fixture");
    wrong.scope.workflow.config.format="json";
    expect(commonSampleCreationSource(common,1,[],[],undefined,"").status).toBe("select_original_configuration");
    expect(commonSampleCreationSource(common,1,[],[],wrong,"").status).toBe("configuration_mismatch");
    expect(commonSampleCreationSource(common,1,[],[],{...original,id:"another-identical-run"},"").status).toBe("configuration_mismatch");
    const choice=commonSampleCreationSource(common,1,[],[],original,"");
    expect(choice.status).toBe("ready");
    expect(choice.run?.id).toBe("right-original");
    expect(choice.run?.scope.workflow?.config.dataDictionary).toEqual({owner:"right-original"});
  });
  it("retries from its own prior run and never borrows the opposite side settings",()=>{
    const old=run("right-failed",1,"common"),other=run("left-origin",0,"original");
    const choice=commonSampleCreationSource(common,1,[old],[],other,"");
    expect(choice.status).toBe("ready");expect(choice.run?.id).toBe("right-failed");
    expect(choice.run?.scope.workflow?.config.dataDictionary).toEqual({owner:"right-failed"});
  });
  it("requires a specific failed run when several exist and blocks uncertain progress",()=>{
    const one=run("right-one",1,"common"),two=run("right-two",1,"common");
    expect(commonSampleCreationSource(common,1,[one,two],[],undefined,"").status).toBe("select_retry_run");
    expect(commonSampleCreationSource(common,1,[one,two],[],undefined,"right-two").run?.id).toBe("right-two");
    expect(commonSampleCreationSource(common,1,[one,{...two,status:"uncertain"}],[],undefined,"right-one").status).toBe("blocked");
  });
  it("keeps older agreements readable without offering a new run when their original selections were not recorded",()=>{
    const legacy=structuredClone(common), leftCommitment=legacy.commitments[0],rightCommitment=legacy.commitments[1];
    if (!leftCommitment?.commonSample || !rightCommitment?.commonSample) throw Error("fixture");
    delete leftCommitment.commonSample.agreement.origins;delete rightCommitment.commonSample.agreement.origins;
    expect(commonSampleCreationSource(legacy,1,[run("right-failed",1,"common")],[],undefined,"").status).toBe("legacy_origin_unavailable");
  });
});
