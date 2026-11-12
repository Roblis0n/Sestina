import { randomUUID } from "node:crypto";
import {
  agentFail,
  kernelBytesHash,
  createAnalysisPythonScript,
  approvedAnalysisCode,
  createAnalysisNotebook,
  createAnalysisExecutionManifest,
  parseAnalysisMethod,
  ANALYSIS_LIMITS,
  WELCH_EXECUTION_CONTRACT,
  OLS_EXECUTION_CONTRACT,
  executionSnapshot,
  previewAnalysisPreparationForCommitment,
  parseAnalysisPreparationCommitment,
  olsCommonSampleRule,
  type KernelRuns,
  type AnalysisExecutionIdentityInput,
  type AnalysisExecutionManifest,
} from "@sestina/core";
import { ToolBroker } from "../agent/tool-broker.js";
import {
  runTrustedAnalysis,
  runIsolatedAnalysis,
  probeAnalysisIsolation,
  analysisBackendCapabilities,
  isolatedAnalysisBackendId,
  type AnalysisBackendResult,
} from "./analysis-backend.js";

export const LOCAL_ANALYSIS_PROVIDER = Object.freeze({
  endpoint: "http://127.0.0.1:1/v1/chat/completions",
  model: "local-fixed-analysis-no-model",
  configGeneration: 1,
  credentialBinding: "none",
  locality: "local" as const,
  maxOutputTokens: 16384,
  timeoutMs: 5000,
});
const PERMISSIONS = Object.freeze({
  read: "approved_input_snapshot",
  write: "managed_candidates",
  network: false,
  subprocesses: false,
} as const);
import { ANALYSIS_ISOLATION_PROFILE, ANALYSIS_ISOLATION_DIGEST, ANALYSIS_OUTPUT_NAMES } from "./analysis-isolation-linux.js";
import { WINDOWS_ANALYSIS_DIGEST } from "./analysis-isolation-windows.js";
const CSV_PARSER = "csv-parse/6.1.0+sestina/1";
export function analysisPlan(runs: KernelRuns, runId: string) {
  const run = runs.read(runId),
    workflow = run.scope.workflow;
  if (workflow?.kind !== "analysis") return null;
  const method = parseAnalysisMethod(workflow.config.method),
    commonSample = method.id === "ols-hc3" ? olsCommonSampleRule(parseAnalysisPreparationCommitment(workflow.config.preparation,method)) : undefined,
    code = workflow.config.backend === "isolated_python"
      ? approvedAnalysisCode(method, workflow.config.execution as {kind:"python"|"notebook";source:string;digest:string}|undefined,commonSample)
      : createAnalysisPythonScript(method,commonSample);
  return {
    method,
    ...(commonSample ? {commonSample} : {}),
    ...(method.id === "welch-two-sample" || method.id === "ols-hc3" || method.version === "2.0.0" ? {preparation:workflow.config.preparation} : {}),
    code,
    codeDigest: kernelBytesHash(code),
    capabilities: workflow.config.backend === "isolated_python" ? {backend:isolatedAnalysisBackendId(),arbitraryCode:"unknown",notebookExecution:"unknown",executionMode:"selected_visible_python_cells_only",evidence:"documented",reason:"probe_required",network:"denied",subprocesses:"denied",platform:`${process.platform}/${process.arch}`} : analysisBackendCapabilities(),
    backend: workflow.config.backend,
    executionStatus: "prepared",
    ...(workflow.config.backend === "isolated_python" ? {isolationProfile:ANALYSIS_ISOLATION_PROFILE,isolationProfileDigest:process.platform === "win32" ? WINDOWS_ANALYSIS_DIGEST : ANALYSIS_ISOLATION_DIGEST,outputSlots:ANALYSIS_OUTPUT_NAMES,capabilityValidation:"required_at_execution"} : {}),
    permissions: PERMISSIONS,
    expectedArtifacts: [
      "analysis.py",
      "analysis.ipynb",
      ...(method.id === "welch-two-sample" || method.id === "ols-hc3" || method.version === "2.0.0" ? ["preparation.json"] : []),
      ...(workflow.config.execution ? (workflow.config.execution as {expectedArtifacts:string[]}).expectedArtifacts : workflow.config.backend === "trusted_statistics" || workflow.config.backend === "isolated_python" ? ["statistics.json"] : []),
    ],
    reproductionPackage: "reproduction.json",
  };
}
interface AnalysisFile {
  name: string;
  text: string;
}
export interface AnalysisJobObservation {
  outcome: AnalysisBackendResult;
  manifest: AnalysisExecutionManifest;
}
export { executionSnapshot } from "@sestina/core";
export function filesFor(
  code: string,
  notebook: string,
  outcome: AnalysisBackendResult,
  preparationText?: string,
): AnalysisFile[] {
  return [
    { name: "analysis.py", text: code },
    { name: "analysis.ipynb", text: notebook },
    ...(preparationText === undefined ? [] : [{name:"preparation.json",text:preparationText}]),
    ...(outcome.artifacts?.map(({name,text})=>({name,text})) ?? (outcome.outputText === null ? [] : [{ name: "statistics.json", text: outcome.outputText }])),
  ];
}
/** Uses the same run lease, source tools, reservations, durable attempts and candidates. */
export class AnalysisJobService {
  private readonly active = new Map<
    string,
    { abort: AbortController; done: Promise<void> }
  >();
  private closed = false;
  private isClosed() {
    return this.closed;
  }
  constructor(readonly runs: KernelRuns) {}
  start(runId: string) {
    if (this.closed) agentFail("illegal_transition");
    if (this.active.has(runId)) return this.runs.read(runId);
    const f = this.runs.claim(runId, `analysis:${randomUUID()}`),
      abort = new AbortController();
    const timer = setInterval(() => {
      try {
        this.runs.heartbeat(f);
      } catch {
        abort.abort();
      }
    }, 10_000);
    const done = this.execute(f, abort.signal)
      .catch((error: unknown) => {
        if (this.isClosed()) return;
        const run = this.runs.read(runId);
        if (["pause_requested", "cancel_requested"].includes(run.status)) {
          this.runs.finishStop(runId);
          return;
        }
        if (run.runEpoch === f.runEpoch && run.status === "running")
          this.runs.finish(
            f,
            error && typeof error === "object" && "code" in error
              ? String(error.code)
              : "analysis_failed",
          );
      })
      .finally(() => {
        clearInterval(timer);
        this.active.delete(runId);
      });
    this.active.set(runId, { abort, done });
    return this.runs.read(runId);
  }
  private async execute(
    f: Parameters<KernelRuns["assertFence"]>[0],
    signal: AbortSignal,
  ) {
    const run = this.runs.read(f.runId),
      workflow = run.scope.workflow ?? agentFail("invalid_record"),
      plan = analysisPlan(this.runs, run.id) ?? agentFail("invalid_record");
    if (
      workflow.kind !== "analysis" ||
      (run.scope.collaboration && run.scope.collaboration.mode !== "single")
    )
      agentFail("permission_denied");
    const [artifactId = "", revisionId = ""] = String(
      workflow.config.sourceKey,
    ).split(":");
    const material =
      run.scope.materials.find(
        (m) => m.artifactId === artifactId && m.revisionId === revisionId,
      ) ?? agentFail("permission_denied");
    const source = this.runs.workflowMaterial(run.id, artifactId);
    const approvedFragmentIds = new Set(material.fragmentIds);
    if (
      !source.fragments.length ||
      source.fragments.length !== material.fragmentIds.length ||
      approvedFragmentIds.size !== material.fragmentIds.length ||
      source.fragments.some(
        (fragment) => !approvedFragmentIds.has(fragment.id),
      )
    )
      agentFail("source_parse_incomplete");
    const broker = new ToolBroker(this.runs, f);
    // The fixed OLS Job consumes the verified complete snapshot below. CSV
    // indexes each cell as a fragment, so reading each one again as an agent
    // tool would exhaust the budget before the Job can start. Keep one real
    // located source anchor; the Kernel verifies the complete granted index,
    // preparation and exact snapshot digest before accepting the result.
    const provenanceFragments = plan.method.id === "ols-hc3"
      ? material.fragmentIds.slice(0, 1)
      : material.fragmentIds;
    for (const fragmentId of provenanceFragments) {
      let offset: number | null = 0;
      while (offset !== null) {
        signal.throwIfAborted();
        const read = await broker.call(
          `analysis-read-${fragmentId}-${offset}`,
          "read_source",
          {
            artifactId,
            revisionId: material.revisionId,
            fragmentId,
            offset,
            limit: 6000,
          },
        );
        if (this.closed) return;
        offset = (JSON.parse(read.text) as { nextOffset: number | null })
          .nextOffset;
      }
    }
    this.runs.assertFence(f);
    signal.throwIfAborted();
    const snapshot = executionSnapshot(source, String(workflow.config.format));
    const preparation = plan.method.id === "welch-two-sample" || plan.method.id === "ols-hc3" || plan.method.version === "2.0.0" ? previewAnalysisPreparationForCommitment(source, {artifactId, revisionId, format:String(workflow.config.format),method:plan.method},workflow.config.preparation) : null;
    if (preparation && (preparation.confirmationDigest !== (workflow.config.preparation as {confirmationDigest:string}).confirmationDigest || preparation.prepared?.status !== "ready")) agentFail("source_changed");
    const isolation = workflow.config.backend === "isolated_python" ? await probeAnalysisIsolation({signal}) : null;
    signal.throwIfAborted(); this.runs.assertFence(f);
    const identity: AnalysisExecutionIdentityInput = {
      schemaVersion: "1.0.0",
      projectId: run.projectId,
      runId: run.id,
      taskId: "task",
      agentId: "coordinator",
      goalRevision: run.goalRevision,
      inputs: [
        {
          materialId: artifactId,
          revision: material.revisionId,
          digest: material.contentHash,
          originalDigest: source.material.original.digest,
          parser: source.material.parser,
        },
      ],
      method: plan.method,
      codeDigest: plan.codeDigest,
      backend:
        workflow.config.backend === "export_only"
          ? "sestina-export-only/1.0.0"
          : workflow.config.backend === "isolated_python" ? isolatedAnalysisBackendId() : analysisBackendCapabilities().backend,
      environment: {
        ...(isolation?.environment ?? {}),
        runtime: isolation ? "python" : "node",
        version: isolation?.environment.version ?? process.versions.node,
        dependencies: isolation ? "standard_library_only" : "none",
        ...(plan.method.id === "welch-two-sample" ? WELCH_EXECUTION_CONTRACT : {}),
        ...(plan.method.id === "ols-hc3" ? OLS_EXECUTION_CONTRACT : {}),
        python: isolation?.environment.version ?? "not_executed",
        selectedSourceDigest: (workflow.config.execution as {digest?:string}|undefined)?.digest ?? plan.codeDigest,
        inputRepresentation:
          source.material.parser === CSV_PARSER
            ? "approved_csv_fields/1.0.0"
            : "approved_parsed_text/1.0.0",
      },
      limits: { ...ANALYSIS_LIMITS, ...(isolation ? {memoryBytes:ANALYSIS_ISOLATION_PROFILE.memoryBytes,cpuSeconds:ANALYSIS_ISOLATION_PROFILE.cpuSeconds,maxFiles:ANALYSIS_ISOLATION_PROFILE.maxFiles,maxProcesses:1} : {}) },
      dataDictionary: workflow.config.dataDictionary as Record<string, string>,
      permissions: PERMISSIONS,
      expectedArtifacts: plan.expectedArtifacts,
      inputSnapshotDigest: kernelBytesHash(snapshot),
      ...(preparation ? {preparation:workflow.config.preparation as NonNullable<AnalysisExecutionIdentityInput["preparation"]>} : {}),
    };
    const prepared = createAnalysisExecutionManifest({
      identity,
      status: "prepared",
      exitCode: null,
      artifacts: [],
      safeLog: [],
      unfinishedSteps: ["execution", "candidate_publication"],
    });
    const attempt = this.runs.reserve(
      f,
      `analysis:g${run.goalRevision}`,
      "tool",
      { name: "analysis_job", arguments: { manifest: prepared } },
      broker.provenance(),
      0,
    );
    const notebook = createAnalysisNotebook(
      plan.code,
      workflow.config.backend === "isolated_python" ? "Reproduction notebook only; execution evidence belongs to the bound isolated Python Job. This generated notebook contains no inherited execution counts or outputs." : "Candidate reproduction. Notebook cells have not been run; any computed result belongs to the separate fixed operator manifest.",
    );
    let observation: AnalysisJobObservation;
    if (
      ["settled", "response_received"].includes(String(attempt.payload.state))
    ) {
      const prior = attempt.payload
        .result as Partial<AnalysisJobObservation> | null;
      if (
        prior?.manifest?.executionIdentity !== prepared.executionIdentity ||
        !prior.outcome
      )
        agentFail("idempotency_conflict");
      observation = { outcome: prior.outcome, manifest: prior.manifest };
      if (attempt.payload.state === "response_received")
        this.runs.settle(run.id, attempt.id);
    } else {
      this.runs.dispatch(f, attempt.id);
      let outcome: AnalysisBackendResult =
        workflow.config.backend === "export_only"
          ? {
              status: "not_executed",
              reason: "arbitrary_code_backend_unavailable",
              statistics: null,
              outputText: null,
              outputDigest: null,
              exitCode: null,
              backend: "sestina-export-only/1.0.0",
              environment: {
                runtime: "node",
                version: process.versions.node,
                dependencies: "none",
              },
              processedRows: 0,
              inputRows: null,
              unprocessedRows: null,
              safeLog: [
                "Export only. No Python or Notebook execution was attempted.",
              ],
            }
          : workflow.config.backend === "isolated_python"
            ? await runIsolatedAnalysis({text:snapshot,format:String(workflow.config.format),method:plan.method,commonSample:plan.commonSample,signal,expectedRuntimeIdentityDigest:isolation?.environment.runtimeIdentityDigest,beforeExecute:()=>{signal.throwIfAborted();this.runs.assertFence(f);this.runs.verifyScope(this.runs.read(run.id).scope);},...(workflow.config.execution ? {code:plan.code} : {})})
          : await runTrustedAnalysis({
              text: snapshot,
              format: String(workflow.config.format),
              method: plan.method,
              signal,
            });
      if (outcome.status === "completed" && workflow.config.execution) {
        const expected = (workflow.config.execution as {expectedArtifacts:string[]}).expectedArtifacts;
        if (expected.some(name=>!outcome.artifacts?.some(artifact=>artifact.name===name))) outcome = {...outcome,status:"failed",reason:"expected_output_missing",safeLog:[...outcome.safeLog,"Required approved outputs were not produced; exit zero alone is insufficient."]};
      }
      if (this.isClosed()) return;
      const files = filesFor(plan.code, notebook, outcome, preparation?.prepared?.snapshotText ?? undefined);
      const manifest = createAnalysisExecutionManifest({
        identity,
        status: outcome.status,
        exitCode: outcome.exitCode,
        artifacts: files.map((a) => ({
          name: a.name,
          digest: kernelBytesHash(a.text),
          bytes: Buffer.byteLength(a.text),
        })),
        safeLog: outcome.safeLog,
        unfinishedSteps:
          outcome.status === "completed"
            ? [
                "user_method_and_result_review",
                ...(workflow.config.backend === "isolated_python" ? [] : ["arbitrary_python_notebook_execution"]),
              ]
            : [outcome.reason ?? "execution", "user_review"],
      });
      observation = { outcome, manifest };
      this.runs.observe(f, attempt.id, observation);
      this.runs.settle(run.id, attempt.id);
    }
    signal.throwIfAborted();
    this.runs.assertFence(f);
    const { outcome, manifest } = observation;
    const artifacts = filesFor(plan.code, notebook, outcome, preparation?.prepared?.snapshotText ?? undefined);
    const sources = [...broker.sourceRefs.keys()];
    for (const [index, artifact] of artifacts.entries()) {
      signal.throwIfAborted();
      await broker.call(`analysis-output-${index}`, "save_candidate", {
        ...artifact,
        rootHandle: run.scope.candidateRootHandle,
        sources,
      });
      if (this.isClosed()) return;
    }
    // Kernel resolves this reference against the settled Job and its approved
    // input/reads; no caller-supplied execution status or statistics are trusted.
    const selection = {
      schemaVersion: "1.0.0",
      kind: "analysis",
      workflowRevision: workflow.revision,
      rulesRevision: null,
      jobAttemptId: attempt.id,
    };
    const saved = await broker.call("analysis-result", "save_candidate", {
      name: "analysis-result.json",
      text: JSON.stringify(selection),
      rootHandle: run.scope.candidateRootHandle,
      sources,
    });
    if (this.isClosed()) return;
    const resultId = (JSON.parse(saved.text) as { candidateId: string })
      .candidateId;
    const reproduction = {
      format: "sestina-reproduction",
      schemaVersion: "1.0.0",
      manifest,
      inputReferences: broker.provenance(),
      files: [
        { name: `input.${String(workflow.config.format)}`, text: snapshot },
        ...artifacts,
        {
          name: "analysis-result.json",
          text: this.runs.candidateText(run.id, resultId),
        },
      ],
      interpretation: null,
      selectedExecution: workflow.config.execution ?? null,
      notebookExecution: workflow.config.backend === "isolated_python" && (workflow.config.execution as {kind?:string}|undefined)?.kind === "notebook" ? {mode:"selected_visible_python_cells",status:outcome.status,inheritedOutputs:"not_used",generatedNotebook:"not_executed"} : "not_executed",
    };
    await broker.call("analysis-reproduction", "save_candidate", {
      name: "reproduction.json",
      text: JSON.stringify(reproduction),
      rootHandle: run.scope.candidateRootHandle,
      sources,
    });
    if (this.isClosed()) return;
    this.runs.finish(
      f,
      outcome.status === "failed"
        ? (outcome.reason ?? "analysis_failed")
        : null,
    );
  }
  stop(runId: string, kind: "pause" | "cancel" | "revoke") {
    const run = this.runs.stop(runId, kind);
    this.active.get(runId)?.abort.abort();
    if (!this.active.has(runId)) this.runs.finishStop(runId);
    return run;
  }
  async wait(runId: string) {
    await this.active.get(runId)?.done;
    return this.runs.details(runId);
  }
  async quiesce() {
    const active=[...this.active];
    for(const [runId] of active)this.stop(runId,"pause");
    await Promise.all(active.map(([,execution])=>execution.done));
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    for (const [runId, job] of this.active) {
      this.runs.stop(runId, "pause");
      job.abort.abort();
      this.runs.finishStop(runId);
    }
  }
}
