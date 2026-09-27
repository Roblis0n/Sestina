import { describe, expect, it } from "vitest";
import { parseWorkflowInput, parseWorkflowResult, validateManagedOutput } from "@sestina/research";

describe("S07 structured contracts", () => {
  it("rejects fabricated authority and unsupported result labels", () => {
    expect(() => parseWorkflowResult({schemaVersion:"1.0.0",kind:"claim_check",workflowRevision:1,rulesRevision:null,rows:[{id:"c1",status:"proven",reason:"model agrees",citations:[],unverified:[],inference:"causal"}]})).toThrow();
    expect(() => parseWorkflowInput({schemaVersion:"1.0.0",kind:"screening",revision:1,config:{rules:{revision:1,object:"youth",time:"any",region:"any",materialTypes:"research",include:"original",exclude:"news",confirmed:false},previousRunId:null}})).toThrow();
  });
  it("validates formats rather than merely accepting a filename", () => {
    expect(() => validateManagedOutput("result.json", "{broken}")).toThrow();
    expect(() => validateManagedOutput("data.csv", 'a,b\n"unfinished')).toThrow();
    expect(() => validateManagedOutput("old.ipynb", '{"nbformat":5}')).toThrow();
    expect(() => validateManagedOutput("result.json", '{"rows":[1,2]}')).not.toThrow();
    expect(() => validateManagedOutput("legacy.md", "unchanged legacy output")).not.toThrow();
  });
});
