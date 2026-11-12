import { afterAll, beforeAll, expect, it } from "vitest";
import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";
import { mkdir, rm } from "node:fs/promises";
import {
  KernelManuscripts,
  KernelManuscriptHandoff,
  WORKFLOW_TOOL_LIMITS,
  openResearchDeliberationKernel,
  type AgentScope,
  type WorkflowInput,
} from "@sestina/core";
import {
  AgentRunService,
  HostRuntimeAdapter,
  ProcessHostRunConnection,
  ToolBroker,
  configureWindowsHostRuntime,
  installationIdentity,
  probeHost,
  releaseHostProbe,
  type HostExecutionConfigurationProvider,
  type HostInstallation,
} from "@sestina/application";
import { parseManuscriptDraftConfig, type MaterialSourceRef } from "@sestina/research";
import { agentFixture, syntheticTransport } from "./agent-fixture.js";
import { manuscriptProtocolReply } from "./synthetic-manuscript.js";

interface ProviderMessage {
  role: string;
  content: string;
  tool_call_id?: string;
  tool_calls?: { id: string; function: { name: string; arguments: string } }[];
}
interface ProviderBody { messages: ProviderMessage[] }
interface ToolCall { id: string; name: string; arguments: unknown }

let installation: HostInstallation | undefined;
let originalTemp: string | undefined;
let originalTmp: string | undefined;
const localTemp = resolve(".tmp/manuscript-pi-test-temp");

it("runs a frozen manuscript draft through real managed Windows Pi source reads and candidate save", async () => {
  if (process.platform !== "win32") return;
  const f = await agentFixture(true, "所选来源：观察到参与者报告改善，但研究没有随机分配。", "selected-source.md");
  let service: AgentRunService | undefined;
  const local = protocolServer();
  try {
    const { provider } = await local.start(),
      pi = required(installation, "managed-pi-installation"),
      identity = await installationIdentity(pi, provider),
      manuscripts = new KernelManuscripts(f.k.database, f.k.projectId);

    await registerMaterial(f, "unused-source", "unused-source.md", "不得离开项目范围的未选内容。");
    const literature = await adoptSelectedLiterature(f),
      sourceRef = literature.sourceRef;
    const initial = await manuscripts.create({
      requestId: "manuscript-pi-source-scope",
      title: "来源范围验证",
      language: "zh-CN",
      selected: { briefVersionId: null, design: null, literature: literature.selection, results: null, reproductionReportId: null },
    });
    const relatedWork = initial.manuscript.sections.find((section) => section.kind === "related_work"),
      selectedBlock = required(relatedWork?.blocks[0], "selected-literature-block"),
      discussion = initial.manuscript.sections.find((section) => section.kind === "discussion"),
      discussionBlock = required(discussion?.blocks[0], "discussion-placeholder"),
      draftInput = manuscripts.draftInput({
        manuscriptId: initial.manuscript.manuscriptId,
        draftId: initial.manuscript.draftId,
        blockIds: [discussionBlock.id],
        contextBlockIds: [selectedBlock.id],
        editKind: "expression",
        instruction: "只调整表达，不改变否定、样本、方法或结论强度。",
        selectedSources: [sourceRef],
        selectedResults: [],
        confirmed: true,
      });
    const workflow = draftInput.workflow as unknown as WorkflowInput,
      scope: AgentScope = {
        ...f.scope,
        provider: { ...f.scope.provider, locality: "external" },
        host: identity,
        managedPi: { schemaVersion: "1.0.0", maxTokens: 200_000, maxDurationMs: 300_000 },
        materials: draftInput.materials,
        tools: ["read_source", "save_candidate"],
        toolLimits: WORKFLOW_TOOL_LIMITS,
        workflow,
      },
      run = f.runs.create({
        requestId: "run-manuscript-real-pi",
        projectSessionId: "session-manuscript-real-pi",
        goal: draftInput.goal,
        scope,
      });
    f.runs.approve(run.id, run.revision, "synthetic-user");
    const runtime = () => new HostRuntimeAdapter(
      () => Promise.resolve(new ProcessHostRunConnection(pi, identity, provider)),
      identity,
    );
    service = new AgentRunService(f.runs, syntheticTransport(scope), runtime);
    service.start(run.id);
    const executed = await service.wait(run.id);
    expect(executed.run.status, JSON.stringify({
      error: executed.run.lastError,
      fixture: String(local.fixtureError),
      requests: local.requests.map((request) => request.messages.flatMap((message) => message.tool_calls?.map((call) => call.function.name) ?? [])),
      scope: { tools: scope.tools, candidateRootHandle: scope.candidateRootHandle, candidateNamePattern: scope.toolLimits.candidateNamePattern },
      attempts: f.runs.repository.records(run.id, "attempt").map((record) => {
        const input = record.payload.input as { name?: unknown; arguments?: Record<string, unknown> } | null,
          args = input?.arguments;
        return {
          state: record.payload.state,
          error: record.payload.errorCode,
          name: input?.name,
          candidateName: args?.name,
          rootHandle: args?.rootHandle,
          sources: args?.sources,
        };
      }),
    })).toBe("completed");
    await service.quiesce();
    service.close();
    service = undefined;

    expect(local.fixtureError).toBeUndefined();
    expect(local.requests.length).toBeGreaterThanOrEqual(2);
    const readOutputs = local.requests.flatMap((request) => request.messages)
      .filter((message) => message.role === "tool")
      .flatMap((message) => { try { return [JSON.parse(message.content) as Record<string, unknown>]; } catch { return []; } })
      .filter((value) => value.sourceKey === `${sourceRef.artifactId}:${sourceRef.revisionId}:${sourceRef.fragmentId}`);
    const completedRead = readOutputs.find((value) => value.nextOffset === null);
    expect(completedRead?.text).toContain("所选来源");
    expect(completedRead?.sourceRef).toEqual(sourceRef);
    expect(JSON.stringify(local.requests)).not.toContain("不得离开项目范围的未选内容");

    const workflowPage = f.runs.workflowRead(run.id),
      result = required(workflowPage.results[0], "manuscript-workflow-result");
    if (result.kind !== "manuscript_draft" || !("payload" in result)) throw Error("synthetic_fixture_missing:manuscript-payload");
    expect(result).toMatchObject({ kind: "manuscript_draft", name: "manuscript-draft.json", blockCount: 1 });
    const candidateId = required(result.candidateId, "manuscript-candidate-id"),
      draftDigest = parseManuscriptDraftConfig(workflow.config).draftDigest;
    expect(result.payload).toMatchObject({
      manuscriptId: initial.manuscript.manuscriptId,
      draftId: initial.manuscript.draftId,
      draftDigest,
      blocks: [{ id: discussionBlock.id, editKind: "expression", text: discussionBlock.text }],
    });
    const updated = await manuscripts.saveCandidate({
      runId: run.id,
      agentCandidateId: candidateId,
      requestId: "apply-manuscript-pi-candidate",
      manuscriptId: initial.manuscript.manuscriptId,
      draftId: initial.manuscript.draftId,
      blockIds: [discussionBlock.id],
    });
    const changed = required(updated.manuscript.sections.flatMap((section) => section.blocks).find((item) => item.id === discussionBlock.id), "saved-manuscript-block"),
      contextProjection = draftInput.workflow.config;
    expect(changed).toMatchObject({ id: discussionBlock.id, text: discussionBlock.text, editOrigin: { kind: "model_candidate", runId: run.id, candidateId } });
    expect(changed.sourceRefs).toEqual([]);
    expect(changed.citations).toEqual([]);
    expect(changed.derivedFromBlocks).toContainEqual({ draftId: initial.manuscript.draftId, blockId: selectedBlock.id, blockDigest: contextProjection.contextBlocks[0]?.blockDigest });

    f.k.close();
    f.k = await openResearchDeliberationKernel(f.root, f.options);
    f.runs = await f.k.agentRuns(f.cap);
    const reopenedKernel = new KernelManuscripts(f.k.database, f.k.projectId),
      reopened = reopenedKernel.read({ manuscriptId: updated.manuscript.manuscriptId, draftId: updated.manuscript.draftId });
    expect(reopened.manuscript.sections.flatMap((section) => section.blocks).find((item) => item.id === discussionBlock.id)).toMatchObject({ text: discussionBlock.text, sourceRefs: [], editOrigin: { candidateId } });
    expect(f.runs.workflowRead(run.id).results[0]?.candidateId).toBe(candidateId);

    const authored = await reopenedKernel.save({
      manuscriptId: reopened.manuscript.manuscriptId,
      draftId: reopened.manuscript.draftId,
      requestId: "manuscript-pi-author-edit",
      edits: [{ blockId: discussionBlock.id, text: "作者解释：所选综述记录参与者报告改善，但未报告随机分配，因此本稿不将此观察写成因果效应。" }],
    }),
      prepared = await f.k.manuscriptPrepareAdoption({
        manuscriptId: authored.manuscript.manuscriptId,
        draftId: authored.manuscript.draftId,
        previewHash: authored.previewHash,
        requestId: "manuscript-pi-prepare-adoption",
        reason: "采纳经作者编辑并保留来源链的合成研究稿件版本",
        target: null,
      }, f.cap),
      effect = required(prepared.review.effectDraft, "manuscript-adoption-effect"),
      receipt = f.k.commitEffect(prepared.review.id, prepared.review.version, effect.previewHash, required(effect.authorityCommandId, "manuscript-authority-command"), f.cap),
      adopted = await f.k.manuscriptRecordAdoption({ manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId, receiptId: receipt.id }, f.cap),
      handoff = new KernelManuscriptHandoff(f.k.database, f.k.projectId).preview({
        manuscriptId: authored.manuscript.manuscriptId,
        draftId: authored.manuscript.draftId,
        artifactId: required(adopted.adoption?.artifactId, "adopted-manuscript-artifact"),
        revisionId: required(adopted.adoption?.revisionId, "adopted-manuscript-revision"),
        attachments: [],
      }),
      indexFile = required(handoff.files.find((file) => file.name === "来源与运行索引.json"), "handoff-index"),
      index = JSON.parse(requiredText(indexFile, "handoff-index")) as { blocks: { blockId: string; sourceRefs: MaterialSourceRef[] }[]; derivedBlockSources: { blockId: string; sourceRefs: MaterialSourceRef[] }[]; attachments: unknown[] };
    expect(handoff.files.map((file) => file.name)).toEqual(["研究稿件.md", "来源与运行索引.json", "交接说明.md"]);
    expect(handoff.canRerun).toBe(false);
    expect(handoff.files.find((file) => file.name === "研究稿件.md")?.text).toContain("作者解释：所选综述记录参与者报告改善");
    expect(index.blocks.find((block) => block.blockId === discussionBlock.id)?.sourceRefs).toEqual([]);
    expect(index.derivedBlockSources).toContainEqual(expect.objectContaining({ blockId: selectedBlock.id, sourceRefs: [sourceRef] }));
    expect(index.attachments).toEqual([]);
    expect(handoff.files.map((file) => file.text).join("\n")).not.toContain("不得离开项目范围的未选内容。");
    const withOriginal = new KernelManuscriptHandoff(f.k.database, f.k.projectId).preview({
      manuscriptId: authored.manuscript.manuscriptId, draftId: authored.manuscript.draftId,
      artifactId: required(adopted.adoption?.artifactId, "selected-original-artifact"), revisionId: required(adopted.adoption?.revisionId, "selected-original-revision"),
      attachments: [{ kind: "material", artifactId: sourceRef.artifactId, revisionId: sourceRef.revisionId }],
    });
    const originalIndexFile = required(withOriginal.files.find(file => file.name === "来源与运行索引.json"), "selected-original-index"),
      originalIndex = JSON.parse(requiredText(originalIndexFile, "selected-original-index")) as { sources: { ref: MaterialSourceRef; originalFileIncluded: boolean; originalFilePath: string | null }[] };
    const indexedOriginal = required(originalIndex.sources.find(source => source.ref.artifactId === sourceRef.artifactId), "selected-original-source");
    expect(indexedOriginal.originalFileIncluded).toBe(true);
    expect(withOriginal.files.some(file => file.name === indexedOriginal.originalFilePath)).toBe(true);
    expect(withOriginal.files).toHaveLength(4);
  } finally {
    await service?.quiesce();
    service?.close();
    f.k.close();
    await local.close();
    await f.close();
  }
}, 180_000);

beforeAll(async () => {
  if (process.platform !== "win32") return;
  originalTemp = process.env.TEMP;
  originalTmp = process.env.TMP;
  await mkdir(localTemp, { recursive: true });
  process.env.TEMP = localTemp;
  process.env.TMP = localTemp;
  configureWindowsHostRuntime(resolve(".tmp/windows-execution"));
  const probe = await probeHost("pi-cli", resolve("runtimes/pi-windows/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  installation = probe.installation;
  await releaseHostProbe(probe.root);
}, 60_000);
afterAll(async () => {
  configureWindowsHostRuntime(undefined);
  if (originalTemp === undefined) delete process.env.TEMP; else process.env.TEMP = originalTemp;
  if (originalTmp === undefined) delete process.env.TMP; else process.env.TMP = originalTmp;
  if (process.platform === "win32") await rm(localTemp, { recursive: true, force: true });
});

function protocolServer() {
  const controller = new AbortController(), requests: ProviderBody[] = [];
  let fixtureError: unknown;
  const server = createServer((request, response) => {
    void (async () => {
      try {
        let text = "";
        for await (const bytes of request) text += String(bytes);
        const body = JSON.parse(text) as ProviderBody;
        requests.push(body);
        if (request.headers.authorization !== "Bearer synthetic-key") throw Error("synthetic_auth_missing");
        const call = manuscriptProtocolReply(body);
        if (call) toolCall(response, call);
        else finalText(response);
      } catch (error) {
        fixtureError = error;
        response.destroy();
      }
    })();
  });
  server.listen(0, "127.0.0.1");
  const ready = once(server, "listening");
  return {
    requests,
    get fixtureError() { return fixtureError; },
    async start() {
      await ready;
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const provider: HostExecutionConfigurationProvider = {
        describe: () => Promise.resolve({
          configurationId: "synthetic-manuscript",
          requestedModel: "synthetic-model",
          runtimeReadPaths: [],
          network: { origin, maxConnections: 1, maxBytes: 2_097_152, maxDurationMs: 300_000 },
          authentication: { kind: "broker" as const, variable: "OPENAI_API_KEY" as const, credentialId: "synthetic", generation: 1 },
        }),
        assertCurrent() { controller.signal.throwIfAborted(); },
        acquire: () => Promise.resolve({ value: "synthetic-key", signal: controller.signal, release() { /* The credential exists only for this synthetic protocol fixture. */ } }),
      };
      return { provider };
    },
    async close() {
      controller.abort();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => { done(); }));
    },
  };
}

function toolCall(response: ServerResponse, call: ToolCall) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.write(`data: ${JSON.stringify({ id: "synthetic-manuscript", object: "chat.completion.chunk", model: "synthetic-model", created: 1, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] }, finish_reason: null }] })}\n\n`);
  response.end(`data: ${JSON.stringify({ id: "synthetic-manuscript", object: "chat.completion.chunk", model: "synthetic-model", created: 1, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 12, completion_tokens: 16, total_tokens: 28 } })}\n\ndata: [DONE]\n\n`);
}
function finalText(response: ServerResponse) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(`data: ${JSON.stringify({ id: "synthetic-manuscript", object: "chat.completion.chunk", model: "synthetic-model", created: 1, choices: [{ index: 0, delta: { content: "Candidate was saved for author review." }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ id: "synthetic-manuscript", object: "chat.completion.chunk", model: "synthetic-model", created: 1, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 16, total_tokens: 28 } })}\n\ndata: [DONE]\n\n`);
}
async function registerMaterial(f: Awaited<ReturnType<typeof agentFixture>>, requestId: string, name: string, text: string) {
  const candidate = await f.k.intakeMaterial({ requestId, name, mode: "text", text }, f.cap),
    review = f.k.createReview(`Register ${name}`, f.cap),
    ready = await f.k.skipAssessment(review.id, review.version, f.cap),
    prepared = f.k.prepareEffect(ready.id, ready.version, { kind: "register_material", candidateId: candidate.id, reason: "Synthetic source scope test" }, f.cap),
    effect = required(prepared.effectDraft, "source-effect");
  f.k.commitEffect(prepared.id, prepared.version, effect.previewHash, required(effect.authorityCommandId, "source-authority"), f.cap);
}
async function adoptSelectedLiterature(f: Awaited<ReturnType<typeof agentFixture>>) {
  const material = f.scope.materials[0];
  if (!material) throw Error("synthetic_fixture_missing:selected-material");
  const workflow: WorkflowInput = {
    schemaVersion: "1.0.0",
    kind: "evidence_matrix",
    revision: 1,
    config: {
      question: "所选合成来源记录了什么观察？",
      extractionGoal: "逐字读取选定来源并保留其限制",
      screeningRunId: null,
      confirmed: true,
      materials: [{ artifactId: material.artifactId, revisionId: material.revisionId, providedScope: "full_text" }],
    },
  };
  const scope: AgentScope = { ...f.scope, materials: [material], tools: ["read_source", "save_candidate"], toolLimits: WORKFLOW_TOOL_LIMITS, workflow },
    run = f.runs.create({ requestId: "manuscript-literature-matrix", projectSessionId: "session-manuscript-literature", goal: "提取所选合成来源", scope });
  f.runs.approve(run.id, run.revision, "synthetic-user");
  const fence = f.runs.claim(run.id, "literature-fixture"), broker = new ToolBroker(f.runs, fence), fragmentId = material.fragmentIds[0];
  if (!fragmentId) throw Error("synthetic_fixture_missing:selected-fragment");
  const read = JSON.parse((await broker.call("literature-source-read", "read_source", { artifactId: material.artifactId, revisionId: material.revisionId, fragmentId, offset: 0, limit: 6000 })).text) as { sourceKey: string; text: string; sourceRef: MaterialSourceRef };
  const rows = [{
    id: "e0", materialId: material.artifactId, concept: "参与者报告的改善", context: "合成观察记录", method: "没有报告随机分配", finding: "来源记录参与者报告改善", limitations: "不能据此推断因果",
    citations: [{ sourceKey: read.sourceKey, start: 0, end: read.text.length, quote: read.text }], unverified: ["此证据仅用于合成权限与来源链测试"],
  }];
  const saved = JSON.parse((await broker.call("literature-matrix-save", "save_candidate", { name: "evidence-matrix.json", text: JSON.stringify({ schemaVersion: "1.0.0", kind: "evidence_matrix", workflowRevision: 1, rows }), rootHandle: scope.candidateRootHandle, sources: [read.sourceKey] })).text) as { candidateId: string };
  const input = { runId: run.id, candidateId: saved.candidateId }, view = f.k.literatureRead(input, f.cap), draft = await f.k.saveLiterature({ ...input, requestId: "manuscript-literature-edit", expectedDraftId: null, edits: view.rows.map((row) => ({ id: row.id, selected: true, fields: row.fields, note: "" })) }, f.cap), review = await f.k.prepareLiterature({ ...input, draftId: required(draft.draftId, "literature-draft-id"), previewHash: draft.previewHash, reason: "采用合成文献条目作为来源范围测试依据", target: null }, f.cap), effect = required(review.effectDraft, "literature-review-effect");
  f.k.commitEffect(review.id, review.version, effect.previewHash, required(effect.authorityCommandId, "literature-authority-command"), f.cap);
  const artifact = f.k.materials(f.cap).artifacts.find((item) => item.revisions.some((revision) => revision.managedMaterial?.literature?.runId === run.id && revision.managedMaterial.literature.kind === "evidence_matrix"));
  if (!artifact?.activeRevisionId) throw Error("synthetic_fixture_missing:adopted-literature-matrix");

  const writingInput = f.k.literatureInput({
    matrix: { artifactId: artifact.id, revisionId: artifact.activeRevisionId },
    entryIds: ["e0"],
    question: "所选合成来源记录了什么观察？",
    section: "相关研究",
    outbound: true,
  }, f.cap);
  const writingScope: AgentScope = {
    ...scope,
    materials: writingInput.materials,
    workflow: writingInput.workflow,
  };
  const writingRun = f.runs.create({
    requestId: "manuscript-literature-prose",
    projectSessionId: "session-manuscript-literature",
    goal: "将所选合成证据整理为可追溯的综述正文",
    scope: writingScope,
  });
  f.runs.approve(writingRun.id, writingRun.revision, "synthetic-user");
  const writingBroker = new ToolBroker(f.runs, f.runs.claim(writingRun.id, "literature-prose-fixture"));
  for (const selected of writingInput.materials) {
    for (const fragment of selected.fragmentIds) {
      await writingBroker.call(`writing-read-${selected.artifactId}-${fragment}`, "read_source", {
        artifactId: selected.artifactId,
        revisionId: selected.revisionId,
        fragmentId: fragment,
        offset: 0,
        limit: 6000,
      });
    }
  }
  const writingCandidate = JSON.parse((await writingBroker.call("literature-prose-save", "save_candidate", {
    name: "literature-draft.json",
    text: JSON.stringify({
      schemaVersion: "1.0.0",
      kind: "literature_draft",
      workflowRevision: 1,
      blocks: [{
        id: "review-paragraph",
        text: "所选来源记录参与者报告改善，但没有随机分配，因此不能推断因果。",
        basis: "evidence",
        entryIds: ["e0"],
        citations: rows.flatMap((row) => row.citations),
        limitations: ["合成夹具仅用于权限与来源链测试"],
      }],
    }),
    rootHandle: writingScope.candidateRootHandle,
    sources: [...writingBroker.sourceRefs.keys()],
  })).text) as { candidateId: string };
  const writingIdentity = { runId: writingRun.id, candidateId: writingCandidate.candidateId };
  const writingView = f.k.literatureRead(writingIdentity, f.cap);
  const writingDraft = await f.k.saveLiterature({
    ...writingIdentity,
    requestId: "manuscript-literature-prose-edit",
    expectedDraftId: null,
    edits: writingView.rows.map((row) => ({ id: row.id, selected: true, text: row.text })),
  }, f.cap);
  const writingReview = await f.k.prepareLiterature({
    ...writingIdentity,
    draftId: required(writingDraft.draftId, "literature-prose-draft-id"),
    previewHash: writingDraft.previewHash,
    reason: "采纳保留原始引文的合成综述正文",
    target: null,
  }, f.cap);
  const writingEffect = required(writingReview.effectDraft, "literature-prose-review-effect");
  f.k.commitEffect(writingReview.id, writingReview.version, writingEffect.previewHash, required(writingEffect.authorityCommandId, "literature-prose-authority-command"), f.cap);
  const prose = f.k.materials(f.cap).artifacts.find((item) => item.revisions.some((revision) => revision.managedMaterial?.literature?.runId === writingRun.id && revision.managedMaterial.literature.kind === "literature_draft"));
  if (!prose?.activeRevisionId) throw Error("synthetic_fixture_missing:adopted-literature-prose");
  return { sourceRef: read.sourceRef, selection: { artifactId: prose.id, revisionId: prose.activeRevisionId } };
}
function required<T>(value: T | null | undefined, name: string): T {
  if (value === null || value === undefined) throw Error(`synthetic_fixture_missing:${name}`);
  return value;
}
function requiredText(file: { encoding?: "utf8" | "base64"; text?: string }, name: string): string {
  if (file.encoding === "base64" || typeof file.text !== "string") throw Error(`synthetic_fixture_missing:${name}`);
  return file.text;
}
