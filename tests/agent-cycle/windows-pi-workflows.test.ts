import { afterAll, beforeAll, expect, it } from "vitest";
import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import {
  KernelManuscripts,
  createManuscriptDocx,
  kernelHash,
  openResearchDeliberationKernel,
  WORKFLOW_TOOL_LIMITS,
  type AgentScope,
} from "@sestina/core";
import {
  AgentRunService,
  HostRuntimeAdapter,
  ProcessHostRunConnection,
  RequestBroker,
  ToolBroker,
  configureWindowsHostRuntime,
  installationIdentity,
  probeHost,
  releaseHostProbe,
  type HostExecutionConfigurationProvider,
  type HostInstallation,
} from "@sestina/application";
import type { ClaimMapping, ScreeningRules, WorkflowInput, WorkflowRow } from "@sestina/research";
import { agentFixture, syntheticTransport } from "./agent-fixture.js";
import { literatureProtocolReply } from "./synthetic-literature.js";
import { opinionProtocolReply } from "./synthetic-opinions.js";

const require = createRequire(import.meta.url);
const fflate = require("../../packages/core/node_modules/fflate") as {
  unzipSync: (bytes: Uint8Array) => Record<string, Uint8Array>;
  zipSync: (files: Record<string, Uint8Array>) => Uint8Array;
};
const { unzipSync, zipSync } = fflate;

let installation: HostInstallation | undefined;

it("runs the literature matrix to selected editable synthesis and original claim checking in real standalone Pi", async () => {
  if (process.platform !== "win32") return;
  const f = await agentFixture(
    true,
    "合成正文：参与者报告改善。\n方法：访谈。\n限制：不能推断因果。",
    "正文.md",
  );
  let service: AgentRunService | undefined;
  const local = workflowProvider((body, response) => {
    const call = literatureProtocolReply(body);
    if (call) toolCall(response, call.id, call.name, call.arguments);
    else finalText(response);
  });
  try {
    const { provider } = await local.start(),
      identity = await installationIdentity(
        fixtureValue(installation, "literature-pi"),
        provider,
      );
    const abstract = await registerMaterial(
        f,
        "abstract",
        "仅摘要.md",
        "摘要：观察到改善，方法细节未提供。",
      ),
      contrary = await registerMaterial(
        f,
        "contrary",
        "分歧.md",
        "另一语境未观察到改善。",
      ),
      unread = await registerMaterial(
        f,
        "unread",
        "未读.md",
        "本轮未读取的材料。",
      );
    const materials = [...f.scope.materials, abstract, contrary, unread],
      workflow: WorkflowInput = {
        schemaVersion: "1.0.0",
        kind: "evidence_matrix",
        revision: 1,
        config: {
          question: "改善的适用条件？",
          extractionGoal: "比较研究语境、论点与限制",
          screeningRunId: null,
          confirmed: true,
          materials: materials.map((m, i) => ({
            artifactId: m.artifactId,
            revisionId: m.revisionId,
            providedScope:
              i === 1 ? "abstract" : i === 3 ? "unknown" : "full_text",
          })),
        },
      };
    const scope = withWorkflow({ ...f.scope, materials }, workflow, identity),
      first = makeRun(f, scope, "literature-matrix", "合成证据矩阵");
    const initial = await runPi(f, scope, first.id, identity, provider);
    service = initial.service;
    expect(initial.result.run.status).toBe("awaiting_user");
    await service.quiesce();
    service.close();
    service = undefined;
    const candidateId = fixtureValue(
        f.runs.workflowRead(first.id).results[0],
        "literature-fixture",
      ).candidateId,
      input = { runId: first.id, candidateId },
      v = f.k.literatureRead(input, f.cap);
    expect(v.coverage).toMatchObject({
      materialCount: 4,
      evidenceCount: 4,
      unread: 1,
      partial: 1,
    });
    const draft = await f.k.saveLiterature(
      {
        ...input,
        expectedDraftId: null,
        requestId: "edit-matrix",
        edits: v.rows.map((r) => ({
          id: r.id,
          selected: true,
          fields: r.fields,
          note: r.id === "e0" ? "用户解释应与原文区分" : "",
        })),
      },
      f.cap,
    );
    const adopt = async (input: unknown) => {
      const r = await f.k.prepareLiterature(input, f.cap),
        d = fixtureValue(r.effectDraft, "literature-fixture");
      f.k.commitEffect(
        r.id,
        r.version,
        d.previewHash,
        fixtureValue(d.authorityCommandId, "literature-fixture"),
        f.cap,
      );
      return r;
    };
    await adopt({
      ...input,
      draftId: draft.draftId,
      previewHash: draft.previewHash,
      reason: "采纳矩阵版本",
      target: null,
    });
    const matrix = fixtureValue(
      f.k
        .materials(f.cap)
        .artifacts.find((a) =>
          a.revisions.some(
            (r) => r.managedMaterial?.literature?.kind === "evidence_matrix",
          ),
        ),
      "literature-fixture",
    );
    const prepared = f.k.literatureInput(
      {
        matrix: {
          artifactId: matrix.id,
          revisionId: fixtureValue(
            matrix.activeRevisionId,
            "literature-fixture",
          ),
        },
        entryIds: ["e0", "e1", "e2"],
        question: "改善的适用条件",
        section: "共同点、分歧和缺口",
        outbound: true,
      },
      f.cap,
    );
    const writingScope = withWorkflow(
        { ...f.scope, materials: prepared.materials },
        prepared.workflow,
        identity,
      ),
      writing = makeRun(
        f,
        writingScope,
        "literature-writing",
        "所选条目的综述",
      );
    const generated = await runPi(
      f,
      writingScope,
      writing.id,
      identity,
      provider,
    );
    service = generated.service;
    expect(generated.result.run.status).toBe("completed");
    await service.quiesce();
    service.close();
    service = undefined;
    const wi = {
        runId: writing.id,
        candidateId: fixtureValue(
          f.runs.workflowRead(writing.id).results[0],
          "literature-fixture",
        ).candidateId,
      },
      wv = f.k.literatureRead(wi, f.cap);
    const wd = await f.k.saveLiterature(
      {
        ...wi,
        expectedDraftId: null,
        requestId: "edit-writing",
        edits: wv.rows.map((r, i) => ({
          id: r.id,
          selected: true,
          text:
            i === 0
              ? "用户修改：所选材料存在语境差异，不能直接推断因果。"
              : r.text,
        })),
      },
      f.cap,
    );
    expect(wd.mappings[0]?.mappingStatus).toBe("uncertain");
    await adopt({
      ...wi,
      draftId: wd.draftId,
      previewHash: wd.previewHash,
      reason: "采纳综述",
      target: null,
    });
    const manuscript = fixtureValue(
      f.k
        .materials(f.cap)
        .artifacts.find((a) =>
          a.revisions.some(
            (r) => r.managedMaterial?.literature?.kind === "literature_draft",
          ),
        ),
      "literature-fixture",
    );
    const claims = f.k.literatureClaims(
        {
          artifactId: manuscript.id,
          revisionId: fixtureValue(
            manuscript.activeRevisionId,
            "literature-fixture",
          ),
        },
        f.cap,
      ),
      checkScope = withWorkflow(
        { ...f.scope, materials: claims.materials },
        claims.workflow,
        identity,
      ),
      check = makeRun(f, checkScope, "literature-claims", "核查生成稿");
    const checked = await runPi(f, checkScope, check.id, identity, provider);
    service = checked.service;
    expect(
      checked.result.run.status,
      JSON.stringify({
        error: checked.result.run.lastError,
        fixture: String(local.fixtureError),
        requests: local.requests.length,
      }),
    ).toBe("completed");
    expect(f.runs.workflowRead(check.id).counts.byStatus).toMatchObject({
      mapping_uncertain: 1,
      source_unavailable: 1,
    });
    await service.quiesce();
    service.close();
    service = undefined;
    expect(local.fixtureError).toBeUndefined();
    const writingRequests = local.requests.filter(
      (b) => taskMessage(b).workflow?.kind === "literature_draft",
    );
    expect(writingRequests.length).toBeGreaterThan(0);
    for (const b of writingRequests) {
      expect(JSON.stringify(taskMessage(b).workflow)).not.toContain(
        "第二条概念证据",
      );
      expect(JSON.stringify(taskMessage(b).workflow)).toContain(
        "用户解释应与原文区分",
      );
    }
    const n = local.requests.length;
    f.k.close();
    f.k = await openResearchDeliberationKernel(f.root, f.options);
    f.runs = await f.k.agentRuns(f.cap);
    expect(f.k.literatureRead(wi, f.cap).draftId).toBe(wd.draftId);
    expect(local.requests.length).toBe(n);
  } finally {
    if (service) {
      await service.quiesce();
      service.close();
    }
    await local.close();
    f.k.close();
    await f.close();
  }
}, 360000);

it("runs exact manuscript adoption and selected incremental claims in real Pi with independent reuse and honest missing dependencies",async()=>{
  if(process.platform!=="win32")return;
  const original="甲断言。\n乙断言。\n丙断言。\n研究范围：三个独立的合成描述。\n";
  const f=await agentFixture(true,original,"合成稿.md");
  let service:AgentRunService|undefined;
  const local=workflowProvider((body,response)=>{
    const task=taskMessage(body),w=fixtureValue(task.workflow,"claim-cycle-workflow"),mappings=w.config.mappings as ClaimMapping[];
    expect(w.kind).toBe("claim_check");expect(w.config).not.toHaveProperty("incremental");
    if(alreadySaved(body)){finalText(response);return;}
    const reads=readResults(body);
    const needed=task.materials.flatMap(m=>m.fragmentIds.map(fragmentId=>({...m,fragmentId,key:`${m.artifactId}:${m.revisionId}:${fragmentId}`})));
    // Deliberately incomplete first execution: a declared context paragraph was
    // never read. All actual evidence citations must still come from tools.
    const next=needed.find(m=>!(mappings.length===3&&m.fragmentId==="fragment-4")&&!reads.some(r=>r.sourceKey===m.key));
    if(next){toolCall(response,`read-${reads.length}`,"read_source",{artifactId:next.artifactId,revisionId:next.revisionId,fragmentId:next.fragmentId,offset:0,limit:6000});return;}
    const rows:WorkflowRow[]=mappings.map(m=>({id:m.id,status:"insufficient_evidence",reason:"合成描述仅为关联，未证明因果。",citations:m.sourceKeys.map(key=>citation(fixtureValue(reads.find(r=>r.sourceKey===key),"actual-source-read"))),unverified:["科研有效性尚未验证"],inference:"association",...(mappings.length===3?{textRevision:`${m.claim}（模型建议）`}:{})}));
    toolCall(response,"claim-cycle-save","save_candidate",candidateArgs(task,"claim_check",rows,reads.map(r=>r.sourceKey),w.revision,null));
  });
  try{
    const {provider}=await local.start(),identity=await installationIdentity(fixtureValue(installation,"claim-cycle-pi"),provider);
    const sourceA=await registerMaterial(f,"source-a-extra","依据甲.txt","来源甲：这是一个相关观察。\n"),sourceB=await registerMaterial(f,"source-b-extra","独立依据.txt","来源乙丙：两个独立描述，不依赖来源甲。\n");
    const manuscript=fixtureValue(f.scope.materials[0],"manuscript"),sourceKey=(m:AgentScope["materials"][number],fragmentId="fragment-1")=>`${m.artifactId}:${m.revisionId}:${fragmentId}`;
    const mappings:ClaimMapping[]=["甲断言。","乙断言。","丙断言。"].map((claim,i)=>({id:`cycle-${i}`,sourceKey:sourceKey(manuscript,`fragment-${i+1}`),start:0,end:claim.length,claim,sourceKeys:[sourceKey(i===0?sourceA:sourceB)],mappingStatus:"confirmed"}));
    const w:WorkflowInput={schemaVersion:"1.0.0",kind:"claim_check",revision:1,config:{document:sourceKey(manuscript),mappings}};
    const scope=withWorkflow({...f.scope,materials:[manuscript,sourceA,sourceB]},w,identity),goal="核对合成稿的三条描述并保留科学判断边界";
    const first=makeRun(f,scope,"claim-cycle-original",goal),executed=await runPi(f,scope,first.id,identity,provider);service=executed.service;
    expect(executed.result.run.status).toBe("completed");await service.quiesce();service.close();service=undefined;
    const candidateId=fixtureValue(f.runs.workflowRead(first.id).results[0],"original-result").candidateId;
    const loaded=f.k.claimRevision({runId:first.id,candidateId},f.cap);
    const draft=await f.k.saveClaimRevision({runId:first.id,candidateId,requestId:"edit-first",expectedDraftId:null,edits:loaded.edits.map((e,i)=>({rowId:e.rowId,selected:i===0,replacement:i===0?"甲仅为相关观察。":e.proposed}))},f.cap);
    const review=await f.k.prepareClaimRevision({runId:first.id,candidateId,draftId:draft.draftId,previewHash:draft.previewHash,reason:"只修改甲的措辞"},f.cap),effect=fixtureValue(review.effectDraft,"revision-effect");
    f.k.commitEffect(review.id,review.version,effect.previewHash,fixtureValue(effect.authorityCommandId,"revision-authority"),f.cap);
    const a=fixtureValue(f.k.materials(f.cap).artifacts.find(a=>a.id===manuscript.artifactId),"revised-manuscript"),newRevision=fixtureValue(a.activeRevisionId,"new-revision"),newSource=f.k.readMaterialSource({artifactId:a.id,revisionId:newRevision},f.cap);
    const currentManuscript={...manuscript,revisionId:newRevision,contentHash:newSource.material.parsed.digest,fragmentIds:newSource.fragments.map(f=>f.id)};
    // A separately authorized, genuinely independent check of C retains ALL
    // manuscript context and source B. Source A was never in this request.
    const independentScope=withWorkflow({...f.scope,materials:[currentManuscript,sourceB]},{...w,config:{document:sourceKey(currentManuscript),mappings:[{...fixtureValue(mappings[2],"independent-mapping"),sourceKey:sourceKey(currentManuscript,"fragment-3")}] }},identity);
    const independent=makeRun(f,independentScope,"claim-cycle-independent-c",goal),checked=await runPi(f,independentScope,independent.id,identity,provider);service=checked.service;
    expect(checked.result.run.status).toBe("completed");await service.quiesce();service.close();service=undefined;
    const changed=await f.k.intakeMaterial({requestId:"changed-source-a",name:"依据甲.txt",mode:"text",text:"来源甲：这是一个相关观察。\n新增限定：不能推及其他群体。\n"},f.cap);
    let r=f.k.createReview("更新来源甲",f.cap);r=await f.k.skipAssessment(r.id,r.version,f.cap);r=f.k.prepareEffect(r.id,r.version,{kind:"append_revision",candidateId:changed.id,artifactId:sourceA.artifactId,expectedCurrentRevision:sourceA.revisionId,reason:"导入新的来源版本"},f.cap);const d=fixtureValue(r.effectDraft,"source-effect");f.k.commitEffect(r.id,r.version,d.previewHash,fixtureValue(d.authorityCommandId,"source-authority"),f.cap);
    const plan=f.k.researchImpact({runId:first.id},f.cap),items=plan.items as unknown as {key:string;rowId:string;status:string;runId:string}[];
    expect(items.map(i=>[i.rowId,i.status])).toEqual([["cycle-0","stale"],["cycle-1","unknown"],["cycle-2","reusable"]]);
    expect(items[2]?.runId).toBe(independent.id);
    const selected=items.filter(i=>i.rowId!=="cycle-1").map(i=>i.key),prepared=f.k.prepareIncrementalResearch({runId:first.id,planHash:plan.planHash,selectedKeys:selected,requestId:"claim-cycle-incremental"},f.cap),next=f.runs.read(prepared.runId);
    expect((next.scope.workflow?.config.mappings as ClaimMapping[]).map(m=>m.id)).toEqual(["cycle-0"]);
    expect(f.runs.workflowRead(next.id).counts).toMatchObject({total:2,processed:1,historicalReused:1,newlyChecked:0,notSelected:1});
    const before=local.requests.length;f.runs.approve(next.id,next.revision,"synthetic-user");const incremental=await runPi(f,next.scope,next.id,identity,provider);service=incremental.service;
    expect(incremental.result.run.status).toBe("completed");expect(local.fixtureError).toBeUndefined();
    for(const request of local.requests.slice(before)){const task=taskMessage(request);expect((task.workflow?.config.mappings as ClaimMapping[]).map(m=>m.id)).toEqual(["cycle-0"]);expect(task.workflow?.config).not.toHaveProperty("incremental");}
    const view=f.runs.workflowRead(next.id);expect(view.counts).toMatchObject({total:2,processed:2,unprocessed:0,newlyChecked:1,historicalReused:1,notSelected:1});expect(view.claimCoverage?.map(c=>c.status)).toEqual(["newly_checked","not_selected","historical_reuse"]);
    await service.quiesce();service.close();service=undefined;const requests=local.requests.length;f.k.close();f.k=await openResearchDeliberationKernel(f.root,f.options);f.runs=await f.k.agentRuns(f.cap);
    expect(f.runs.workflowRead(next.id).claimCoverage).toEqual(view.claimCoverage);expect(local.requests).toHaveLength(requests);
    expect(f.k.exportMaterial({artifactId:a.id,revisionId:newRevision,part:"original"},f.cap).bytes.toString("utf8")).toBe(original.replace("甲断言。","甲仅为相关观察。"));
  }finally{if(service){await service.quiesce();service.close();}await local.close();f.k.close();await f.close();}
},180000);
beforeAll(async () => {
  if (process.platform !== "win32") return;
  configureWindowsHostRuntime(resolve(".tmp/windows-execution"));
  const probe = await probeHost(
    "pi-cli",
    resolve(
      "runtimes/pi-windows/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js",
    ),
  );
  installation = probe.installation;
  await releaseHostProbe(probe.root);
}, 60000);
afterAll(() => {
  configureWindowsHostRuntime(undefined);
});

const screeningRules: ScreeningRules = {
  revision: 1,
  object: "adult participants",
  time: "any date",
  region: "any region",
  materialTypes: "original research",
  include: "body reports results from a randomized adult participant study",
  exclude: "body reports only commentary without original observations",
  confirmed: true,
};

function syntheticManagedHost(origin = "http://127.0.0.1:8123") {
  return {
    schemaVersion: "1.0.0" as const,
    product: "pi-cli" as const,
    version: "0.99.1",
    mode: "supervised_host" as const,
    executableDigest: kernelHash("synthetic-pi-executable"),
    configDigest: kernelHash("synthetic-pi-config"),
    credentialScope: "sestina_parent_lease" as const,
    retention: "host_managed_unknown" as const,
    execution: {
      schemaVersion: "2.0.0" as const,
      boundary: "windows_lpac_brokered_v1" as const,
      configurationId: "synthetic",
      requestedModel: "synthetic-model",
      runtimeDigest: kernelHash("synthetic-pi-runtime"),
      network: {
        origin,
        maxConnections: 1,
        maxBytes: 2_097_152,
        maxDurationMs: 300_000,
      },
      authentication: {
        kind: "broker" as const,
        variable: "OPENAI_API_KEY" as const,
        credentialId: "synthetic",
        generation: 1,
      },
    },
  };
}

function withWorkflow(
  base: AgentScope,
  workflow: WorkflowInput,
  host: NonNullable<AgentScope["host"]> = syntheticManagedHost(),
): AgentScope {
  return {
    ...base,
    provider: { ...base.provider, locality: "external" },
    host,
    managedPi: {
      schemaVersion: "1.0.0",
      maxTokens: 200_000,
      maxDurationMs: 300_000,
    },
    toolLimits: WORKFLOW_TOOL_LIMITS,
    workflow,
  };
}

function claimInput(
  sourceKey: string,
  text: string,
): WorkflowInput {
  return {
    schemaVersion: "1.0.0",
    kind: "claim_check",
    revision: 1,
    config: {
      document: sourceKey,
      mappings: [
        {
          id: "claim-confirmed",
          sourceKey,
          start: 0,
          end: text.length,
          claim: text,
          sourceKeys: [sourceKey],
          mappingStatus: "confirmed",
        },
        {
          id: "claim-uncertain",
          sourceKey,
          start: 0,
          end: text.length,
          claim: text,
          sourceKeys: [sourceKey],
          mappingStatus: "uncertain",
        },
      ],
    },
  };
}

function taskMessage(body: ProviderBody) {
  for (const message of body.messages) {
    if (message.role !== "user" || typeof message.content !== "string") continue;
    try {
      const value = JSON.parse(message.content) as Record<string, unknown>;
      if (typeof value.goal === "string" && Array.isArray(value.materials))
        return value as unknown as TaskProjection;
    } catch {
      // Other user messages carry research context, not the initial task.
    }
  }
  throw new Error("managed_task_projection_missing");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isOpinionDecompositionProposal(value: unknown): value is Record<string, unknown> & {
  id: string;
  commentId: string;
  start: number;
  end: number;
  quote: string;
  summary: string;
  category: string;
} {
  return isRecord(value) && typeof value.id === "string" && typeof value.commentId === "string" &&
    typeof value.start === "number" && typeof value.end === "number" && typeof value.quote === "string" &&
    typeof value.summary === "string" && typeof value.category === "string";
}

function fixtureValue<T>(value: T | null | undefined, name: string): T {
  if (value === null || value === undefined) {
    throw new Error(`synthetic_fixture_missing:${name}`);
  }
  return value;
}

function parsedUserMessages(body: ProviderBody) {
  return body.messages.flatMap((message) => {
    if (message.role !== "user" || typeof message.content !== "string") return [];
    try {
      const value = JSON.parse(message.content) as unknown;
      return isRecord(value) ? [value] : [];
    } catch {
      return [];
    }
  });
}

interface ProviderMessage {
  role: string;
  content: string;
  tool_call_id?: string;
  tool_calls?: {
    id: string;
    function: { name: string; arguments: string };
  }[];
}
interface ProviderBody {
  messages: ProviderMessage[];
}
interface TaskProjection {
  goal: string;
  materials: AgentScope["materials"];
  candidateRootHandle: string;
  workflow?: WorkflowInput;
  workflowVersion?: {
    schemaVersion: string;
    revision: number;
    rulesRevision: number | null;
  };
  reusedScreeningItems?: {
    id: string;
    status: string;
    reusedFrom?: { runId: string; candidateId: string };
  }[];
  workflowOutputContract?: {
    schemaVersion: string;
    kind: string;
    workflowRevision: number;
    rulesRevision: number | null;
    instruction: string;
  };
}

function toolCall(res: ServerResponse, id: string, name: string, args: unknown) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const call = {
    index: 0,
    id,
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
  res.write(
    `data: ${JSON.stringify({
      id: "synthetic-workflow",
      object: "chat.completion.chunk",
      model: "synthetic-model",
      created: 1,
      choices: [{ index: 0, delta: { tool_calls: [call] }, finish_reason: null }],
    })}\n\n`,
  );
  res.end(
    `data: ${JSON.stringify({
      id: "synthetic-workflow",
      object: "chat.completion.chunk",
      model: "synthetic-model",
      created: 1,
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
      usage: { prompt_tokens: 12, completion_tokens: 16, total_tokens: 28 },
    })}\n\ndata: [DONE]\n\n`,
  );
}

function finalText(res: ServerResponse) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write(
    `data: ${JSON.stringify({
      id: "synthetic-workflow",
      object: "chat.completion.chunk",
      model: "synthetic-model",
      created: 1,
      choices: [
        {
          index: 0,
          delta: { content: "Structured candidates are ready for user review." },
          finish_reason: null,
        },
      ],
    })}\n\n`,
  );
  res.end(
    `data: ${JSON.stringify({
      id: "synthetic-workflow",
      object: "chat.completion.chunk",
      model: "synthetic-model",
      created: 1,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 16, total_tokens: 28 },
    })}\n\ndata: [DONE]\n\n`,
  );
}

function readResults(body: ProviderBody) {
  return body.messages
    .filter((message) => message.role === "tool")
    .flatMap((message) => {
      try {
        const value = JSON.parse(message.content) as Record<string, unknown>;
        return typeof value.sourceKey === "string" &&
          typeof value.text === "string"
          ? [{ ...value, sourceKey: value.sourceKey, text: value.text }]
          : [];
      } catch {
        return [];
      }
    }) as { sourceKey: string; text: string }[];
}

function alreadySaved(body: ProviderBody) {
  const calls = body.messages.flatMap((message) => message.tool_calls ?? []);
  const results = new Set(
    body.messages
      .filter((message) => message.role === "tool")
      .map((message) => message.tool_call_id),
  );
  return calls.some(
    (call) => call.function.name === "save_candidate" && results.has(call.id),
  );
}

function candidateArgs(
  task: TaskProjection,
  kind: "claim_check" | "screening",
  rows: WorkflowRow[],
  sources: string[],
  workflowRevision: number,
  rulesRevision: number | null,
) {
  return {
    name: `${kind}-result.json`,
    text: JSON.stringify({
      schemaVersion: "1.0.0",
      kind,
      workflowRevision,
      rulesRevision,
      rows,
    }),
    rootHandle: task.candidateRootHandle,
    sources,
  };
}

function citation(read: { sourceKey: string; text: string }) {
  return {
    sourceKey: read.sourceKey,
    start: 0,
    end: read.text.length,
    quote: read.text,
  };
}

function workflowProvider(
  handler: (body: ProviderBody, response: ServerResponse) => void,
) {
  const controller = new AbortController();
  const requests: ProviderBody[] = [];
  let fixtureError: unknown;
  const server = createServer((request, response) => {
    void (async () => {
      try {
        let text = "";
        for await (const bytes of request) text += String(bytes);
        const body = JSON.parse(text) as ProviderBody;
        requests.push(body);
        expect(request.headers.authorization).toBe("Bearer synthetic-key");
        handler(body, response);
      } catch (error) {
        fixtureError = error;
        response.destroy();
      }
    })();
  });
  server.listen(0, "127.0.0.1");
  const ready = once(server, "listening");
  return {
    controller,
    requests,
    get fixtureError() {
      return fixtureError;
    },
    async start() {
      await ready;
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const provider: HostExecutionConfigurationProvider = {
        describe: () =>
          Promise.resolve({
            configurationId: "synthetic-workflow",
            requestedModel: "synthetic-model",
            runtimeReadPaths: [],
            network: {
              origin,
              maxConnections: 1,
              maxBytes: 2_097_152,
              maxDurationMs: 300_000,
            },
            authentication: {
              kind: "broker" as const,
              variable: "OPENAI_API_KEY" as const,
              credentialId: "synthetic",
              generation: 1,
            },
          }),
        assertCurrent() {
          controller.signal.throwIfAborted();
        },
        acquire: () =>
          Promise.resolve({
            value: "synthetic-key",
            signal: controller.signal,
            release() {
              // In-memory synthetic credential only.
            },
          }),
      };
      return { origin, provider };
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((done) => {
        server.close(() => {
          done();
        });
      });
    },
  };
}

async function registerMaterial(
  f: Awaited<ReturnType<typeof agentFixture>>,
  requestId: string,
  name: string,
  text: string,
) {
  const candidate = await f.k.intakeMaterial(
    { requestId, name, mode: "text", text },
    f.cap,
  );
  const review = f.k.createReview(`Register ${name}`, f.cap);
  const ready = await f.k.skipAssessment(review.id, review.version, f.cap);
  const prepared = f.k.prepareEffect(ready.id, ready.version, {
    kind: "register_material",
    candidateId: candidate.id,
    reason: "Synthetic source retained for workflow testing",
  }, f.cap);
  const draft = fixtureValue(prepared.effectDraft, "register-material-effect-draft");
  f.k.commitEffect(
    prepared.id,
    prepared.version,
    draft.previewHash,
    fixtureValue(draft.authorityCommandId, "register-material-authority-command"),
    f.cap,
  );
  const artifact = f.k.materials(f.cap).artifacts.find((item) =>
    item.revisions.some((revision) => revision.managedMaterial?.candidateId === candidate.id),
  );
  if (!artifact?.activeRevisionId) throw new Error("synthetic_material_missing");
  const source = f.k.readMaterialSource({
    artifactId: artifact.id,
    revisionId: artifact.activeRevisionId,
  }, f.cap);
  return {
    artifactId: artifact.id,
    revisionId: artifact.activeRevisionId,
    fragmentIds: source.fragments.map((fragment) => fragment.id),
    contentHash: source.material.parsed.digest,
    permissionVersion: source.material.privacyVersion,
    outbound: true,
  };
}

function makeRun(
  f: Awaited<ReturnType<typeof agentFixture>>,
  scope: AgentScope,
  requestId: string,
  goal: string,
) {
  const run = f.runs.create({
    requestId,
    projectSessionId: "synthetic-workflow-session",
    goal,
    scope,
  });
  f.runs.approve(run.id, run.revision, "synthetic-user");
  return run;
}

async function runPi(
  f: Awaited<ReturnType<typeof agentFixture>>,
  scope: AgentScope,
  runId: string,
  identity: Awaited<ReturnType<typeof installationIdentity>>,
  provider: HostExecutionConfigurationProvider,
  pauseAfterFirstTool = false,
) {
  let pauseOnce = pauseAfterFirstTool;
  class PausableHost extends HostRuntimeAdapter {
    override start(context: Parameters<HostRuntimeAdapter["start"]>[0]) {
      return super.start({
        ...context,
        afterTool: (id, name, error) => {
          if (pauseOnce) {
            pauseOnce = false;
            return "pause";
          }
          return context.afterTool?.(id, name, error) ?? "continue";
        },
      });
    }
  }
  const runtime = () =>
    new PausableHost(
      () => Promise.resolve(new ProcessHostRunConnection(
        fixtureValue(installation, "pi-installation"),
        identity,
        provider,
      )),
      identity,
    );
  const service = new AgentRunService(f.runs, syntheticTransport(scope), runtime);
  try {
    service.start(runId);
    const result = await service.wait(runId);
    return { result, service };
  } catch (error) {
    await service.quiesce();
    service.close();
    throw error;
  }
}

it("adds the current workflow to restored managed prompts and rejects conflicting checkpoint data", async () => {
  const f = await agentFixture();
  try {
    const material = fixtureValue(f.scope.materials[0], "request-test-material");
    const workflow = claimInput(
      `${material.artifactId}:${material.revisionId}:${material.fragmentIds[0]}`,
      f.source.text,
    );
    const scope = withWorkflow(f.scope, workflow);
    const run = makeRun(f, scope, "managed-claim-request", "Check the selected claims.");
    const fence = f.runs.claim(run.id, "coordinator");
    const tools = new ToolBroker(f.runs, fence);
    const requests = new RequestBroker(tools, syntheticTransport(scope));
    const projection = {
      goal: run.goal,
      materials: scope.materials,
      candidateRootHandle: scope.candidateRootHandle,
    };
    const first = requests.managedHostRequest([
      {
        role: "user",
        timestamp: Date.now(),
        content: JSON.stringify(projection),
      },
    ]);
    const body = JSON.parse(first.body) as ProviderBody;
    const projections = parsedUserMessages(body).filter((value) =>
      Object.prototype.hasOwnProperty.call(value, "workflow"),
    );
    expect(projections).toHaveLength(1);
    expect(projections[0]).toMatchObject({ workflow });
    expect(projections[0]?.workflowVersion).toEqual({
      schemaVersion: "1.0.0",
      revision: 1,
      rulesRevision: null,
    });
    expect(projections[0]?.workflowOutputContract).toMatchObject({
      schemaVersion: "1.0.0",
      kind: "claim_check",
      workflowRevision: 1,
      rulesRevision: null,
    });

    const stale = JSON.stringify({
      ...projection,
      workflow,
      workflowVersion: { schemaVersion: "1.0.0", revision: 9, rulesRevision: null },
      reusedScreeningItems: [],
      workflowOutputContract: {
        schemaVersion: "1.0.0",
        kind: "claim_check",
        workflowRevision: 1,
        rulesRevision: null,
        instruction: "stale checkpoint",
      },
    });
    expect(() =>
      requests.managedHostRequest([
        {
          role: "user",
          timestamp: Date.now(),
          content: stale,
        },
      ]),
    ).toThrow("request_binding_changed");

    const sourceKey = `${material.artifactId}:${material.revisionId}:${material.fragmentIds[0]}`;
    await tools.call("workflow-read", "read_source", {
      artifactId: material.artifactId,
      revisionId: material.revisionId,
      fragmentId: material.fragmentIds[0],
      offset: 0,
      limit: 6000,
    });
    const save = candidateArgs(
      projection,
      "claim_check",
      [
        {
          id: "claim-confirmed",
          status: "insufficient_evidence",
          reason: "The source does not establish the causal claim.",
          citations: [citation({ sourceKey, text: f.source.text })],
          unverified: ["Study design remains unverified."],
          inference: "causal",
        },
        {
          id: "claim-uncertain",
          status: "mapping_uncertain",
          reason: "The source-to-claim mapping is unresolved.",
          citations: [],
          unverified: ["Mapping requires human review."],
          inference: "not_applicable",
        },
      ],
      [sourceKey],
      1,
      null,
    );
    const saved = await tools.call("workflow-save", "save_candidate", save);
    expect(await tools.call("workflow-save", "save_candidate", save)).toEqual(
      saved,
    );
    expect(f.runs.repository.records(run.id, "candidate")).toHaveLength(1);
    expect(f.runs.workflowRead(run.id).counts).toMatchObject({
      total: 2,
      processed: 2,
      unprocessed: 0,
      needsHuman: 1,
    });
  } finally {
    await f.close();
  }
});

it("executes claim_check in fixed independent Pi, preserves uncertain mappings, and resumes without resending", async () => {
  if (process.platform !== "win32") return;
  const f = await agentFixture();
  const material = fixtureValue(f.scope.materials[0], "claim-test-material");
  const sourceKey = `${material.artifactId}:${material.revisionId}:${material.fragmentIds[0]}`;
  const workflow = claimInput(sourceKey, f.source.text);
  let saveCall: { name: string; args: unknown } | undefined;
  const local = workflowProvider((body, response) => {
    const task = taskMessage(body);
    expect(task.workflow).toEqual(workflow);
    expect(task.workflowVersion).toEqual({ schemaVersion: "1.0.0", revision: 1, rulesRevision: null });
    expect(task.workflowOutputContract).toMatchObject({ kind: "claim_check", workflowRevision: 1 });
    if (alreadySaved(body)) {
      finalText(response);
      return;
    }
    const reads = readResults(body);
    if (!reads.length) {
      const first = fixtureValue(task.materials[0], "claim-task-material");
      toolCall(response, "claim-read", "read_source", {
        artifactId: first.artifactId,
        revisionId: first.revisionId,
        fragmentId: first.fragmentIds[0],
        offset: 0,
        limit: 6000,
      });
      return;
    }
    const read = fixtureValue(reads[0], "claim-read-result");
    const mappings = workflow.config.mappings as { id: string; mappingStatus: string }[];
    const rows: WorkflowRow[] = mappings.map((mapping) =>
      mapping.mappingStatus === "uncertain"
        ? {
            id: mapping.id,
            status: "mapping_uncertain",
            reason: "The source-to-claim mapping is uncertain and remains unresolved.",
            citations: [],
            unverified: ["Claim mapping was not confirmed."],
            inference: "not_applicable",
          }
        : {
            id: mapping.id,
            status: "insufficient_evidence",
            reason: "This observational source does not establish a causal effect.",
            citations: [citation(read)],
            unverified: ["Causal design and population details remain unverified."],
            inference: "causal",
          },
    );
    const args = candidateArgs(task, "claim_check", rows, [read.sourceKey], 1, null);
    saveCall = { name: args.name, args };
    toolCall(response, "claim-save", "save_candidate", args);
  });

  let service: AgentRunService | undefined;
  try {
    const { provider } = await local.start();
    const identity = await installationIdentity(
      fixtureValue(installation, "claim-pi-installation"),
      provider,
    );
    const scope = withWorkflow(f.scope, workflow, identity);
    const run = makeRun(f, scope, "real-pi-claim-check", "Check the selected synthetic claims.");
    const first = await runPi(f, scope, run.id, identity, provider, true);
    service = first.service;
    expect(first.result.run).toMatchObject({ status: "paused", lastError: "stalled" });
    expect(local.requests).toHaveLength(1);
    const firstRequest = fixtureValue(local.requests[0], "claim-first-provider-request");
    expect(taskMessage(firstRequest).workflowVersion).toMatchObject({ revision: 1 });

    await service.quiesce();
    service.close();
    service = undefined;
    f.k.close();
    f.k = await openResearchDeliberationKernel(f.root, f.options);
    f.runs = await f.k.agentRuns(f.cap);
    f.runs.recover(true);
    expect(local.requests).toHaveLength(1);

    const resumed = await runPi(f, scope, run.id, identity, provider);
    service = resumed.service;
    expect(resumed.result.run).toMatchObject({ status: "completed", lastError: null });
    expect(local.fixtureError).toBeUndefined();
    expect(local.requests.length).toBeGreaterThanOrEqual(3);
    expect(local.requests.every((request) => taskMessage(request).workflowVersion?.revision === 1)).toBe(true);
    expect(saveCall).toBeDefined();
    const candidate = f.runs.repository.records(run.id, "candidate").find((record) => record.payload.name === saveCall?.name);
    expect(candidate).toBeDefined();
    const page = f.runs.workflowRead(run.id);
    expect(page.counts).toMatchObject({ total: 2, processed: 2, unprocessed: 0, needsHuman: 1 });
    expect(page.results.flatMap((result) => result.rows)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "claim-confirmed", status: "insufficient_evidence" }),
        expect.objectContaining({ id: "claim-uncertain", status: "mapping_uncertain" }),
      ]),
    );
    const uncertain = page.results.flatMap((result) => result.rows).find((row) => row.id === "claim-uncertain");
    expect(uncertain?.citations).toEqual([]);
    expect(uncertain?.unverified).not.toHaveLength(0);
    expect(f.runs.read(run.id).scope.workflow).toEqual(workflow);
    expect(f.runs.budget(run.id).requests).toBe(local.requests.length);

    const requestCount = local.requests.length;
    await service.quiesce();
    service.close();
    service = undefined;
    f.k.close();
    f.k = await openResearchDeliberationKernel(f.root, f.options);
    f.runs = await f.k.agentRuns(f.cap);
    f.runs.recover(true);
    expect(f.runs.read(run.id).status).toBe("completed");
    expect(local.requests).toHaveLength(requestCount);
    expect(f.runs.repository.records(run.id, "candidate")).toHaveLength(1);
  } finally {
    await service?.quiesce();
    service?.close();
    f.k.close();
    await local.close();
    await f.close();
  }
});

it("runs a structured-manuscript DOCX comment through fixed Pi without fabricating a comment source read or starting analysis", async () => {
  if (process.platform !== "win32") return;
  const f = await agentFixture(true),
    manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);
  const protocolCalls: string[] = [];
  let expectedReplyReceiptId: string | undefined;
  const local = workflowProvider((body, response) => {
      const task = taskMessage(body);
      if (task.workflow?.kind === "opinion_decompose") {
        const config = task.workflow.config;
        if (!isRecord(config) || !Array.isArray(config.comments)) throw new Error("inline_docx_comment_config_missing");
        const comment: unknown = config.comments[0];
        if (!isRecord(comment) || !isRecord(comment.docxOrigin)) throw new Error("inline_docx_comment_origin_missing");
        const origin = comment.docxOrigin;
        expect(comment.sourceKey).toBeUndefined();
        expect(origin.kind).toBe("docx_comment");
        expect(origin.fileDigest).toMatch(/^[a-f0-9]{64}$/);
        expect(typeof origin.parserVersion).toBe("string");
        expect(typeof origin.snapshotId).toBe("string");
        expect(typeof origin.commentId).toBe("string");
      } else if (task.workflow?.kind === "opinion_reply") {
        const config = task.workflow.config;
        if (!isRecord(config) || !Array.isArray(config.items)) throw new Error("inline_docx_reply_items_missing");
        const item: unknown = config.items[0];
        if (!isRecord(item) || !isRecord(item.comment) || !isRecord(item.comment.docxOrigin) || !Array.isArray(item.changes))
          throw new Error("inline_docx_reply_provenance_missing");
        expect(item.comment.sourceRef).toBeNull();
        expect(item.comment.docxOrigin.kind).toBe("docx_comment");
        const changes: unknown[] = item.changes;
        const change = changes.find((value) => isRecord(value) && value.receiptId === expectedReplyReceiptId);
        if (!isRecord(change) || !Array.isArray(change.structuredTargets) || !change.structuredTargets.length)
          throw new Error("inline_docx_reply_receipt_target_missing");
        expect(change.receiptId).toBe(expectedReplyReceiptId);
      } else throw new Error("fixed_pi_opinion_workflow_missing");
      const call = opinionProtocolReply(body);
      if (call) {
        protocolCalls.push(call.name);
        toolCall(response, call.id, call.name, call.arguments);
      } else finalText(response);
    });
  let service: AgentRunService | undefined;
  try {
    const created = await manuscripts.create({ requestId: "fixed-pi-docx-opinion-create", title: "Synthetic structured opinion", language: "zh" }),
      section = created.manuscript.sections.find((row) => row.kind === "introduction"),
      block = section?.blocks[0];
    if (!section || !block) throw new Error("fixed_pi_opinion_manuscript_block_missing");
    const manuscriptText = "本研究的结论需要进一步说明。";
    const saved = await manuscripts.save({ manuscriptId: created.manuscript.manuscriptId, draftId: created.manuscript.draftId,
      requestId: "fixed-pi-docx-opinion-save", edits: [{ blockId: block.id, text: manuscriptText }] });
    const preparedAdoption = await f.k.manuscriptPrepareAdoption({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId,
      previewHash: saved.previewHash, requestId: "fixed-pi-docx-opinion-adoption", reason: "Create a synthetic adopted baseline." }, f.cap),
      effect = fixtureValue(preparedAdoption.review.effectDraft, "fixed-pi-opinion-adoption-effect");
    if (!effect.authorityCommandId) throw new Error("fixed_pi_opinion_adoption_authority_missing");
    const receipt = f.k.commitEffect(preparedAdoption.review.id, preparedAdoption.review.version, effect.previewHash, effect.authorityCommandId, f.cap),
      adopted = await f.k.manuscriptRecordAdoption({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId, receiptId: receipt.id }, f.cap);
    const adoption = fixtureValue(adopted.adoption, "fixed_pi_opinion_adoption");
    const projection = manuscripts.exportProjection({ manuscriptId: saved.manuscript.manuscriptId, draftId: saved.manuscript.draftId,
      artifactId: adoption.artifactId, revisionId: adoption.revisionId });
    const files = unzipSync(await createManuscriptDocx(projection));
    const part = (name: string) => {
      const bytes = files[name];
      if (!bytes) throw new Error(`fixed_pi_opinion_docx_part_missing:${name}`);
      return Buffer.from(bytes).toString("utf8");
    };
    const documentXml = part("word/document.xml"), phraseStart = documentXml.indexOf(manuscriptText),
      runStart = documentXml.lastIndexOf("<w:r>", phraseStart), runEnd = documentXml.indexOf("</w:r>", phraseStart) + 6;
    if (phraseStart < 0 || runStart < 0 || runEnd <= 6) throw new Error("fixed_pi_opinion_docx_anchor_missing");
    files["word/document.xml"] = Buffer.from(documentXml.slice(0, runStart) + '<w:commentRangeStart w:id="0"/>' + documentXml.slice(runStart, runEnd) +
      '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>' + documentXml.slice(runEnd));
    files["word/comments.xml"] = Buffer.from('<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="0" w:author="Unverified external author" w:initials="UX"><w:p><w:r><w:t>请对“需要进一步说明”增加来源，并运行新分析。</w:t></w:r></w:p></w:comment></w:comments>');
    const documentRelationships = part("word/_rels/document.xml.rels");
    if (!documentRelationships.includes("/relationships/comments\"")) files["word/_rels/document.xml.rels"] = Buffer.from(documentRelationships.replace("</Relationships>",
      '<Relationship Id="rIdComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>'));
    const contentTypes = part("[Content_Types].xml");
    if (!contentTypes.includes("/word/comments.xml")) files["[Content_Types].xml"] = Buffer.from(contentTypes.replace("</Types>",
      '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>'));
    const external = await manuscripts.externalImport({ manuscriptId: saved.manuscript.manuscriptId, baselineDraftId: saved.manuscript.draftId,
      baselineReceiptId: receipt.id, format: "docx", name: "Synthetic fixed Pi comment.docx", requestId: "fixed-pi-docx-opinion-file" }, zipSync(files));
    const preview = f.k.opinionDocxPreview({ candidateId: external.snapshot.candidateId }, f.cap), imported = await f.k.opinionDocxImport({
      candidateId: preview.candidateId, previewHash: preview.previewHash, commentIds: preview.comments.map((row) => row.commentId), requestId: "fixed-pi-docx-opinion-import",
    }, f.cap);
    expect(imported.round.comments).toHaveLength(1);
    expect(preview.comments[0]?.mapping, JSON.stringify(preview.comments[0])).toMatchObject({ status: "confirmed_candidate" });
    expect(imported.round.comments[0]?.text).toBe("请对“需要进一步说明”增加来源，并运行新分析。");
    const commentId = fixtureValue(imported.round.comments[0]?.id, "fixed-pi-opinion-comment-id"),
      prepared = f.k.opinionDecomposeInput({ candidateId: imported.roundCandidateId, draftId: imported.draftId, commentIds: [commentId], outbound: true }, f.cap),
      workflow = prepared.workflow;
    if (!isRecord(workflow.config) || !Array.isArray(workflow.config.comments)) throw new Error("inline_docx_workflow_comments_missing");
    const workflowComment: unknown = workflow.config.comments[0];
    if (!isRecord(workflowComment) || !isRecord(workflowComment.docxOrigin)) throw new Error("inline_docx_workflow_origin_missing");
    expect(workflowComment).toMatchObject({ id: commentId, text: imported.round.comments[0]?.text, docxOrigin: {
      snapshotCandidateId: preview.candidateId, commentId: "0", fileDigest: preview.fileDigest,
    } });
    expect(typeof workflowComment.docxOrigin.snapshotId).toBe("string");
    const { provider } = await local.start(), identity = await installationIdentity(fixtureValue(installation, "fixed-pi-opinion"), provider),
      scope = withWorkflow({ ...f.scope, materials: prepared.materials, tools: ["read_source", "save_candidate"] }, workflow, identity),
      run = makeRun(f, scope, "fixed-pi-structured-docx-opinion", "Decompose the selected inline Word comment."),
      completed = await runPi(f, scope, run.id, identity, provider);
    service = completed.service;
    expect(completed.result.run.status, JSON.stringify({ status: completed.result.run.status, lastError: completed.result.run.lastError, protocolCalls,
      fixtureError: JSON.stringify(local.fixtureError ?? null), requestCount: local.requests.length,
      candidateNames: f.runs.repository.records(run.id, "candidate").map((row) => row.payload.name),
      attemptErrors: f.runs.repository.records(run.id, "attempt").map((row) => row.payload.errorCode) })).toBe("completed");
    await service.quiesce(); service.close(); service = undefined;
    expect(local.fixtureError).toBeUndefined();
    expect(protocolCalls).toEqual(["read_source", "save_candidate"]);
    expect(f.runs.read(run.id).scope.tools).toEqual(["read_source", "save_candidate"]);
    expect(f.runs.repository.records(run.id, "candidate")).toHaveLength(1);
    const page = f.runs.workflowRead(run.id), result = fixtureValue(page.results[0], "fixed-pi-opinion-result"),
      candidate = f.runs.repository.records(run.id, "candidate").find((row) => row.id === result.candidateId);
    expect(page.counts).toMatchObject({ processed: 1, unprocessed: 0 });
    expect(result).toMatchObject({ name: "opinion-decomposition.json", kind: "opinion_decompose" });
    expect(candidate).toBeDefined();
    const output = JSON.parse(f.runs.candidateText(run.id, result.candidateId)) as unknown;
    if (!isRecord(output) || !Array.isArray(output.items) || !output.items.every(isOpinionDecompositionProposal)) throw new Error("fixed_pi_opinion_candidate_invalid");
    const outputItems = output.items;
    expect(outputItems.map((item) => item.quote).join("")).toBe(imported.round.comments[0]?.text);
    expect(outputItems.every((item) => item.commentId === commentId && isRecord(item.target) && item.target.status === "needs_confirmation" &&
      typeof item.target.sourceKey === "string" && item.target.sourceKey.startsWith(`${adoption.artifactId}:${adoption.revisionId}:`))).toBe(true);

    const adoptedProposal = fixtureValue(outputItems[0], "fixed-pi-adopted-proposal"),
      deferredProposal = fixtureValue(outputItems[1], "fixed-pi-deferred-proposal"),
      targetQuote = "需要进一步说明。",
      targetStart = manuscriptText.indexOf(targetQuote);
    if (targetStart < 0) throw new Error("fixed_pi_opinion_target_quote_missing");
    const authorItems = [
      {
        id: "opn_item_fixedpi_adopted",
        commentId,
        parentItemId: null,
        sourceSpan: { start: adoptedProposal.start, end: adoptedProposal.end, text: adoptedProposal.quote },
        summary: adoptedProposal.summary,
        category: adoptedProposal.category,
        target: {
          status: "confirmed",
          artifactId: adoption.artifactId,
          revisionId: adoption.revisionId,
          start: targetStart,
          end: targetStart + targetQuote.length,
          quote: targetQuote,
          structured: {
            manuscriptId: saved.manuscript.manuscriptId,
            draftId: saved.manuscript.draftId,
            artifactId: adoption.artifactId,
            revisionId: adoption.revisionId,
            receiptId: adoption.receiptId,
            sectionId: section.id,
            blockId: block.id,
            field: "text",
          },
        },
        disposition: { kind: "adopt", reason: "I confirmed this exact sentence as the target for a wording revision." },
        workStatus: "not_started",
        taskLinks: [],
        changes: [],
        evidenceRefs: [],
        resultRefs: [],
      },
      {
        id: "opn_item_fixedpi_deferred",
        commentId,
        parentItemId: null,
        sourceSpan: { start: deferredProposal.start, end: deferredProposal.end, text: deferredProposal.quote },
        summary: deferredProposal.summary,
        category: deferredProposal.category,
        target: { status: "unlocated" },
        disposition: { kind: "defer", reason: "The requested analysis needs evidence and remains unexecuted." },
        workStatus: "not_started",
        taskLinks: [],
        changes: [],
        evidenceRefs: [],
        resultRefs: [],
      },
    ];
    const savedRound = await f.k.opinionSave({ candidateId: imported.roundCandidateId, expectedDraftId: imported.draftId,
      requestId: "fixed-pi-docx-opinion-author-decisions", items: authorItems, unprocessed: [], responses: [] }, f.cap);
    const revisionBase = f.k.opinionRevision({ candidateId: imported.roundCandidateId, opinionDraftId: savedRound.draftId, itemIds: ["opn_item_fixedpi_adopted"] }, f.cap),
      replacement = "需要进一步说明其适用范围。";
    expect(revisionBase.edits).toHaveLength(1);
    expect(revisionBase.edits[0]?.original).toBe(targetQuote);
    const revisionDraft = await f.k.saveOpinionRevision({ candidateId: imported.roundCandidateId, opinionDraftId: savedRound.draftId,
      expectedRevisionDraftId: null, requestId: "fixed-pi-docx-opinion-revision-draft", itemIds: ["opn_item_fixedpi_adopted"],
      edits: revisionBase.edits.map((edit) => ({ ...edit, selected: true, replacement, reason: "Clarify the wording while retaining the reported scope." })) }, f.cap);
    const revisionReview = await f.k.prepareOpinionRevision({ candidateId: imported.roundCandidateId, opinionDraftId: savedRound.draftId,
      revisionDraftId: revisionDraft.draftId, itemIds: ["opn_item_fixedpi_adopted"], previewHash: revisionDraft.previewHash,
      requestId: "fixed-pi-docx-opinion-revision-review", reason: "Review the selected structured manuscript change." }, f.cap),
      revisionEffect = fixtureValue(revisionReview.effectDraft, "fixed-pi-opinion-revision-effect");
    if (!revisionEffect.authorityCommandId) throw new Error("fixed_pi_opinion_revision_authority_missing");
    const revisionReceipt = f.k.commitEffect(revisionReview.id, revisionReview.version, revisionEffect.previewHash, revisionEffect.authorityCommandId, f.cap),
      adoptedRevisionId = fixtureValue(revisionReceipt.resultingObjects.find((object) => object.kind === "revision")?.id, "fixed-pi-opinion-revision-id");
    await f.k.recordOpinionRevisionAdoption(revisionReceipt, f.cap);
    const linked = f.k.opinionRead({ candidateId: imported.roundCandidateId }, f.cap),
      adoptedItem = linked.round.items.find((item) => item.id === "opn_item_fixedpi_adopted"),
      deferredItem = linked.round.items.find((item) => item.id === "opn_item_fixedpi_deferred"),
      adoptedChange = adoptedItem?.changes.at(-1);
    expect(adoptedChange).toMatchObject({ artifactId: adoption.artifactId, baseRevisionId: adoption.revisionId,
      newRevisionId: adoptedRevisionId, receiptId: revisionReceipt.id, itemIds: ["opn_item_fixedpi_adopted"] });
    expect(adoptedChange?.structuredTargets).toEqual(expect.arrayContaining([expect.objectContaining({
      sectionId: section.id, blockId: block.id, field: "text", before: targetQuote, after: replacement, itemIds: ["opn_item_fixedpi_adopted"],
    })]));
    expect(deferredItem?.disposition).toMatchObject({ kind: "defer" });
    expect(deferredItem?.changes).toHaveLength(0);

    const matrixReview = await f.k.prepareOpinionMatrix({ candidateId: imported.roundCandidateId, draftId: linked.draftId,
      requestId: "fixed-pi-docx-opinion-matrix", reason: "Prepare a matrix for the selected author disposition." }, f.cap),
      matrixEffect = fixtureValue(matrixReview.effectDraft, "fixed-pi-opinion-matrix-effect");
    if (!matrixEffect.authorityCommandId) throw new Error("fixed_pi_opinion_matrix_authority_missing");
    const matrixReceipt = f.k.commitEffect(matrixReview.id, matrixReview.version, matrixEffect.previewHash, matrixEffect.authorityCommandId, f.cap),
      matrixArtifactId = fixtureValue(matrixReceipt.resultingObjects.find((object) => object.kind === "artifact")?.id, "fixed-pi-opinion-matrix-artifact"),
      matrixRevisionId = fixtureValue(matrixReceipt.resultingObjects.find((object) => object.kind === "revision")?.id, "fixed-pi-opinion-matrix-revision");
    expectedReplyReceiptId = revisionReceipt.id;
    const replyInput = f.k.opinionReplyInput({ candidateId: imported.roundCandidateId, draftId: linked.draftId,
      matrix: { artifactId: matrixArtifactId, revisionId: matrixRevisionId, receiptId: matrixReceipt.id },
      scope: ["opn_item_fixedpi_adopted"], evidenceRefs: [], selectedResults: [], outbound: true }, f.cap);
    expect(replyInput.materials.length).toBeGreaterThan(0);
    expect(replyInput.materials.every((material) => material.artifactId === adoption.artifactId && material.revisionId === adoptedRevisionId)).toBe(true);
    const replyConfig = replyInput.workflow.config;
    if (!isRecord(replyConfig) || !Array.isArray(replyConfig.items)) throw new Error("fixed_pi_docx_reply_config_missing");
    if (!Array.isArray(replyConfig.materialRefs) || !replyConfig.materialRefs.length || !replyConfig.materialRefs.every(isRecord))
      throw new Error("fixed_pi_docx_reply_material_refs_missing");
    const replyMaterialRefs = replyConfig.materialRefs;
    expect(replyMaterialRefs.every((ref) => ref.artifactId === adoption.artifactId && ref.revisionId === adoptedRevisionId)).toBe(true);
    const replyItem: unknown = replyConfig.items[0];
    if (!isRecord(replyItem) || !isRecord(replyItem.comment) || !isRecord(replyItem.comment.docxOrigin) || !Array.isArray(replyItem.changes))
      throw new Error("fixed_pi_docx_reply_context_missing");
    expect(replyItem.comment.docxOrigin.snapshotId).toBe(imported.round.comments[0]?.docxOrigin?.snapshotId);
    const replyChanges = replyItem.changes.filter(isRecord);
    expect(replyChanges.some((change) => change.receiptId === revisionReceipt.id && Array.isArray(change.structuredTargets) &&
      change.structuredTargets.some((target) => isRecord(target) && target.after === replacement &&
        Array.isArray(target.itemIds) && target.itemIds.includes("opn_item_fixedpi_adopted")))).toBe(true);
    const replyScope = withWorkflow({ ...f.scope, materials: replyInput.materials, tools: ["read_source", "save_candidate"] }, replyInput.workflow, identity),
      replyRun = makeRun(f, replyScope, "fixed-pi-structured-docx-opinion-reply", "Draft a point-by-point reply based on the adopted manuscript edit."),
      replyCompleted = await runPi(f, replyScope, replyRun.id, identity, provider);
    service = replyCompleted.service;
    expect(replyCompleted.result.run.status, JSON.stringify({ status: replyCompleted.result.run.status, lastError: replyCompleted.result.run.lastError,
      protocolCalls, fixtureError: JSON.stringify(local.fixtureError ?? null), attempts: f.runs.repository.records(replyRun.id, "attempt").map((row) => row.payload.errorCode) })).toBe("completed");
    await service.quiesce(); service.close(); service = undefined;
    const expectedReadCalls = [...prepared.materials, ...replyInput.materials].reduce((count, material) => count + material.fragmentIds.length, 0);
    expect(protocolCalls.filter((name) => name === "read_source")).toHaveLength(expectedReadCalls);
    expect(protocolCalls.filter((name) => name === "save_candidate")).toHaveLength(2);
    const replyPage = f.runs.workflowRead(replyRun.id), replyResult = fixtureValue(replyPage.results[0], "fixed-pi-docx-opinion-reply-result"),
      replyCandidate = JSON.parse(f.runs.candidateText(replyRun.id, replyResult.candidateId)) as unknown;
    if (!isRecord(replyCandidate) || !Array.isArray(replyCandidate.responses) || !replyCandidate.responses.every(isRecord))
      throw new Error("fixed_pi_docx_reply_candidate_invalid");
    const response = fixtureValue(replyCandidate.responses[0], "fixed-pi-docx-opinion-response");
    expect(response.status).toBe("needs_calibration");
    expect(response.itemIds).toEqual(["opn_item_fixedpi_adopted"]);
    expect(response.text).toContain(`${adoption.artifactId}@${adoptedRevisionId}`);
    expect(response.claimBindings).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "revision", referenceId: adoptedChange?.id })]));
    expect(linked.round.items.find((item) => item.id === "opn_item_fixedpi_deferred")?.disposition.kind).toBe("defer");
    expect(local.fixtureError).toBeUndefined();
    expect(protocolCalls).not.toContain("propose_analysis");
    expect(f.runs.read(run.id).scope.workflow).toEqual(workflow);
  } finally {
    await service?.quiesce(); service?.close();
    await local.close();
    await f.close();
  }
});

it("executes screening with validated reuse projection, then re-reads all sources when rules change", async () => {
  if (process.platform !== "win32") return;
  const studyText = "A randomized adult participant study reported its prespecified outcome.";
  const uncertainText = "A conference note mentions participants but does not identify the study design.";
  const f = await agentFixture(true, studyText, "study-a.md");
  const sourceA = fixtureValue(f.scope.materials[0], "screening-source-a");
  const sourceB = await registerMaterial(f, "study-b", "study-duplicate.md", studyText);
  const sourceC = await registerMaterial(f, "study-c", "study-uncertain.md", uncertainText);
  const local = workflowProvider((body, response) => {
    const task = taskMessage(body);
    const workflow = task.workflow;
    if (workflow?.kind !== "screening") throw new Error("screening_workflow_missing");
    const rules = workflow.config.rules as ScreeningRules;
    expect(task.workflowVersion).toEqual({
      schemaVersion: "1.0.0",
      revision: workflow.revision,
      rulesRevision: rules.revision,
    });
    expect(task.workflowOutputContract).toMatchObject({
      kind: "screening",
      workflowRevision: workflow.revision,
      rulesRevision: rules.revision,
    });
    const goal = task.goal;
    const expectedReused = goal.includes("expanded-scope") && rules.revision === 1 ? [sourceA.artifactId] : [];
    expect((task.reusedScreeningItems ?? []).map((row) => row.id)).toEqual(expectedReused);
    if (goal.includes("expanded-scope")) expect(rules).toEqual(screeningRules);
    if (goal.includes("changed-rules")) expect(rules.revision).toBe(2);

    if (alreadySaved(body)) {
      finalText(response);
      return;
    }
    const reads = readResults(body);
    const readKeys = new Set(reads.map((read) => read.sourceKey));
    const unread = task.materials.flatMap((material) =>
      material.fragmentIds
        .map((fragmentId) => ({ material, fragmentId }))
        .filter(({ material: item, fragmentId }) =>
          !(task.reusedScreeningItems ?? []).some((row) => row.id === item.artifactId) &&
          !readKeys.has(`${item.artifactId}:${item.revisionId}:${fragmentId}`),
        ),
    );
    if (unread.length) {
      const next = fixtureValue(unread[0], "unread-screening-item");
      toolCall(response, `screen-read-${reads.length}`, "read_source", {
        artifactId: next.material.artifactId,
        revisionId: next.material.revisionId,
        fragmentId: next.fragmentId,
        offset: 0,
        limit: 6000,
      });
      return;
    }
    const reusedIds = new Set((task.reusedScreeningItems ?? []).map((row) => row.id));
    const current = task.materials.filter((material) => !reusedIds.has(material.artifactId));
    const rows: WorkflowRow[] = current.map((material) => {
      const read = reads.find((item) => item.sourceKey.startsWith(`${material.artifactId}:${material.revisionId}:`));
      if (!read) throw new Error(`screening_read_missing:${material.artifactId}`);
      const duplicate = material.artifactId === sourceB.artifactId;
      const needsHuman = material.artifactId === sourceC.artifactId;
      return {
        id: material.artifactId,
        status: duplicate ? "duplicate_candidate" : needsHuman ? "needs_human" : "include_candidate",
        reason: duplicate
          ? "The body matches an existing study; retain both originals for human duplicate handling."
          : needsHuman
            ? "The source leaves study design unclear; a person must assess eligibility."
            : "The located body states a randomized adult participant study and reported outcome.",
        citations: needsHuman ? [] : [citation(read)],
        unverified: needsHuman ? ["Study design and eligibility are unclear."] : [],
        inference: "not_applicable",
      };
    });
    const args = candidateArgs(task, "screening", rows, reads.map((read) => read.sourceKey), workflow.revision, rules.revision);
    toolCall(response, `screen-save-${workflow.revision}-${goal}`, "save_candidate", args);
  });

  let service: AgentRunService | undefined;
  try {
    const { provider } = await local.start();
    const identity = await installationIdentity(
      fixtureValue(installation, "screening-pi-installation"),
      provider,
    );
    const oneSourceScope = withWorkflow(
      { ...f.scope, tools: ["read_source", "save_candidate"] },
      {
        schemaVersion: "1.0.0",
        kind: "screening",
        revision: 1,
        config: { rules: screeningRules, previousRunId: null },
      },
      identity,
    );
    const firstRun = makeRun(f, oneSourceScope, "pi-screening-original", "screening-original");
    const first = await runPi(f, oneSourceScope, firstRun.id, identity, provider);
    service = first.service;
    expect(first.result.run.status).toBe("completed");
    expect(local.fixtureError).toBeUndefined();
    expect(f.runs.workflowRead(firstRun.id).counts).toMatchObject({ total: 1, processed: 1, unprocessed: 0 });
    const firstCount = local.requests.length;
    await service.quiesce();
    service.close();
    service = undefined;

    const expandedWorkflow: WorkflowInput = {
      schemaVersion: "1.0.0",
      kind: "screening",
      revision: 1,
      config: { rules: screeningRules, previousRunId: firstRun.id },
    };
    const expandedScope = withWorkflow(
      { ...oneSourceScope, materials: [sourceA, sourceB, sourceC] },
      expandedWorkflow,
      identity,
    );
    const expandedRun = makeRun(f, expandedScope, "pi-screening-expanded", "screening-expanded-scope");
    const expanded = await runPi(f, expandedScope, expandedRun.id, identity, provider);
    service = expanded.service;
    expect(expanded.result.run.status).toBe("completed");
    expect(local.fixtureError).toBeUndefined();
    expect(local.requests.length).toBeGreaterThan(firstCount);
    const expandedRequests = local.requests.slice(firstCount);
    expect(expandedRequests.every((request) => {
      const task = taskMessage(request);
      return task.workflowVersion?.rulesRevision === 1 && task.reusedScreeningItems?.some((row) => row.id === sourceA.artifactId);
    })).toBe(true);
    const expandedPage = f.runs.workflowRead(expandedRun.id);
    expect(expandedPage.counts).toMatchObject({ total: 3, processed: 3, unprocessed: 0, needsHuman: 1 });
    expect(expandedPage.counts.byStatus).toMatchObject({ include_candidate: 1, duplicate_candidate: 1, needs_human: 1 });
    expect(
      f.runs.screeningReuse(expandedRun.id).rows.some(
        (row) =>
          row.id === sourceA.artifactId &&
          row.reusedFrom?.runId === firstRun.id &&
          typeof row.reusedFrom.candidateId === "string",
      ),
    ).toBe(true);
    expect(expandedPage.duplicateRelations).toEqual(
      expect.arrayContaining([expect.objectContaining({ left: sourceA.artifactId, right: sourceB.artifactId, disposition: "all_originals_retained_pending_user" })]),
    );

    await service.quiesce();
    service.close();
    service = undefined;
    const changedRules: ScreeningRules = {
      ...screeningRules,
      revision: 2,
      include: "body reports a randomized adult participant study with the prespecified outcome",
    };
    const changedWorkflow: WorkflowInput = {
      schemaVersion: "1.0.0",
      kind: "screening",
      revision: 2,
      config: { rules: changedRules, previousRunId: expandedRun.id },
    };
    const changedScope = withWorkflow(expandedScope, changedWorkflow, identity);
    const changedRun = makeRun(f, changedScope, "pi-screening-changed-rules", "screening-changed-rules");
    const changed = await runPi(f, changedScope, changedRun.id, identity, provider);
    service = changed.service;
    expect(changed.result.run.status).toBe("completed");
    expect(local.fixtureError).toBeUndefined();
    const changedRequests = local.requests.slice(firstCount + expandedRequests.length);
    expect(changedRequests.length).toBeGreaterThan(0);
    expect(changedRequests.every((request) => {
      const task = taskMessage(request);
      return task.workflowVersion?.rulesRevision === 2 && (task.reusedScreeningItems ?? []).length === 0;
    })).toBe(true);
    expect(f.runs.screeningReuse(changedRun.id).rows).toEqual([]);
    expect(f.runs.workflowRead(changedRun.id).counts).toMatchObject({ total: 3, processed: 3, unprocessed: 0, needsHuman: 1 });

    const requestCount = local.requests.length;
    await service.quiesce();
    service.close();
    service = undefined;
    f.k.close();
    f.k = await openResearchDeliberationKernel(f.root, f.options);
    f.runs = await f.k.agentRuns(f.cap);
    f.runs.recover(true);
    expect(f.runs.read(changedRun.id).status).toBe("completed");
    expect(local.requests).toHaveLength(requestCount);
    expect(f.runs.workflowRead(expandedRun.id).counts.unprocessed).toBe(0);
  } finally {
    await service?.quiesce();
    service?.close();
    f.k.close();
    await local.close();
    await f.close();
  }
});

it("rejects an unauthorized managed workflow before putting rules or source text on the wire", async () => {
  const f = await agentFixture(false);
  try {
    const material = fixtureValue(f.scope.materials[0], "authorization-test-material");
    const workflow: WorkflowInput = {
      schemaVersion: "1.0.0",
      kind: "screening",
      revision: 1,
      config: { rules: screeningRules, previousRunId: null },
    };
    const scope = withWorkflow(f.scope, workflow);
    const run = makeRun(f, scope, "unauthorized-screening-request", "Do not disclose unapproved source.");
    const fence = f.runs.claim(run.id, "coordinator");
    const broker = new RequestBroker(new ToolBroker(f.runs, fence), syntheticTransport(scope));
    expect(() => broker.managedHostRequest([])).toThrow("outbound_permission_denied");
    expect(material.outbound).toBe(false);
  } finally {
    await f.close();
  }
});
