import { bibliographyMetadataChoices, previewBibliographyMetadataSelection, importBibliographyMetadataSelection } from "./research-workflows/bibliography-selection.js";
import { windowsPiOutboundPreview } from "./agent/hosts/task-prompt.js";
import {
  openResearchDeliberationKernel,
  createKernelProject,
  previewKernelPreMigrationRestore,
  restoreKernelPreMigrationBackup,
  previewKernelMigration,
  migrateKernelProject,
  recoverKernelMigration,
  kernelHash,
  repairMissingKernelBrief,
  KernelFault,
  KernelApplicationFault,
  kernelRecord,
  kernelText,
  kernelInteger,
  type KernelApplicationOptions,
  type ResearchDeliberationKernel,
  ProjectRecoveryConfirmationService,
  createProjectStateBackup,
  createPreUpgradeProjectStateBackup,
  inspectProjectRecovery,
  inspectRecoveryDiagnostics,
  rescueProjectMetadata,
  recoverInterruptedProjectStateRestore,
  type CoreResult,
} from "@sestina/core";
import { HostDraftBridge } from "./host-draft-bridge.js";
import { TaskHandoff } from "./agent/handoff-envelope.js";
import { KERNEL_READ_ONLY_COMMANDS, type KernelApplicationPort } from "@sestina/application-ports";
import { AgentRunService } from "./agent/run-service.js";
import { HostRuntimeAdapter } from "./agent/hosts/runtime-adapter.js";
import { HostRegistry } from "./agent/hosts/registry.js";
import type { HostExecutionConfigurationProvider } from "./agent/hosts/execution-config.js";
import { TEAM_TOOLS } from "@sestina/core";
import type { HostProduct } from "./agent/hosts/protocol.js";
import { PiRuntimeAdapter } from "./agent/pi-runtime-adapter.js";
import { AGENT_DEFAULT_BUDGET, AGENT_TOOL_LIMITS, AGENT_TOOLS, agentFail, agentId, type KernelRuns, type AgentRun } from "@sestina/core";
import type { ManagedAgentTransport } from "./agent/request-broker.js";
import { WORKFLOW_TOOL_LIMITS, parseWorkflowInput, importBibliography, exportBibliography, parseBibliographyEntry, type BibliographyFormat } from "@sestina/core";
import { probeAnalysisIsolation } from "./research-workflows/analysis-backend.js";
import { AnalysisJobService, LOCAL_ANALYSIS_PROVIDER, analysisPlan } from "./research-workflows/analysis-job.js";
import { analysisPlansForApplication } from "./research-workflows/pi-analysis-job.js";
import { ANALYSIS_AGENT_TOOLS, RESULTS_TOOLS } from "@sestina/core";
import { prepareBibliographyMetadataQuery, queryBibliographyMetadata, type BibliographyMetadataCapability, type BibliographyMetadataQuery } from "./research-workflows/bibliography-service.js";

// Project leases serialize processes; this map also coalesces concurrent calls in this process.
const metadataQueries = new Map<string, { queryDigest: string; pending: Promise<unknown> }>();

/** Thin transport mapping; state transitions and authority checks remain in Core. */
export class KernelApplicationApi implements KernelApplicationPort {
  #kernel: ResearchDeliberationKernel | undefined;
  #projectPath: string | undefined;
  #opening = false;
  #openingOpId = 0;
  #epoch = 0;
  #disposed = false;
  #readOnly = false;
  #maintaining = false;
  #runs: KernelRuns | undefined;
  #agent: AgentRunService | undefined;
  #analysis: AnalysisJobService | undefined;
  readonly #hosts: HostRegistry;
  readonly #recovery = new ProjectRecoveryConfirmationService();
  get maintaining() {
    return this.#maintaining;
  }
  readonly #capability = Object.freeze({});
  readonly #bridge = new HostDraftBridge(
    (body, connectionId) => {
      if (!this.#kernel) throw new KernelFault("illegal_transition");
      return this.#kernel.importReviewEnvelope(body, connectionId);
    },
    (connectionId, invocationId) =>
      this.#kernel?.hostDraftStatus(connectionId, invocationId),
  );
  constructor(
    private readonly options: Omit<KernelApplicationOptions, "resolveUser"> & {agentTransport?: ManagedAgentTransport; hostExecutionConfiguration?: HostExecutionConfigurationProvider; bundledHostPaths?: Partial<Record<HostProduct, string>>},
  ) { this.#hosts = new HostRegistry(options.hostExecutionConfiguration, options.bundledHostPaths); }
  private runtimeFor(run: AgentRun) {
    const host = run.scope.host;
    return host ? new HostRuntimeAdapter(() => this.#hosts.createRunConnection(host),host) : new PiRuntimeAdapter();
  }
  get active() {
    return this.#kernel !== undefined && !this.#disposed;
  }
  get disposed() {
    return this.#disposed;
  }
  status() {
    return {
      projectId: this.#kernel?.projectId ?? null,
      sessionGeneration: this.#epoch,
      automaticSend: false,
      readOnly: this.#readOnly,
    };
  }
  /** Trusted native main only; this is not a renderer or public MCP command. */
  async hostExecutionTarget(input:unknown) {
    const value=kernelRecord(input,["product","projectId","sessionGeneration"]);
    if(!this.#kernel||this.#readOnly||this.#maintaining||this.#disposed||value.projectId!==this.#kernel.projectId||value.sessionGeneration!==this.#epoch)throw new KernelApplicationFault("authority_required",["project_session_changed"]);
    kernelText(value.product,40);
    const epoch=this.#epoch, kernel=this.#kernel;
    const result=await this.#hosts.executionTarget(value.product as HostProduct);
    // Re-read the getter after the asynchronous probe; earlier private-field narrowing is stale.
    if(epoch!==this.#epoch||kernel!==this.#kernel||this.maintaining)throw new KernelApplicationFault("authority_required",["project_session_changed"]);
    return result;
  }
  async quiesce() { await Promise.all([this.#agent?.quiesce(), this.#analysis?.quiesce()]); }
  close(options?: { dispose?: boolean }) {
    this.#agent?.close(); this.#agent=undefined;this.#analysis?.close();this.#analysis=undefined;this.#runs=undefined;this.#hosts.close();
    if (options?.dispose) {
      this.#disposed = true;
    }
    this.#epoch++;
    this.#bridge.close();
    const k = this.#kernel;
    this.#kernel = undefined;
    k?.close();
  }
  dispose() {
    this.close({ dispose: true });
  }
  async create(input: unknown) {
    if (this.#disposed || this.#opening || this.#maintaining)
      throw new KernelFault("storage_unavailable");
    const body = kernelRecord(input, ["projectPath", "title", "confirmed"]);
    kernelText(body.projectPath, 4096);
    if (this.#agent || this.#analysis) {
      const before = this.#epoch; this.#opening = true;
      try { await this.quiesce(); if (this.#epoch !== before || this.disposed) throw new KernelFault("storage_unavailable"); }
      finally { this.#opening = false; }
    }
    this.close();
    const epoch = this.#epoch;
    this.#opening = true;
    try {
      await createKernelProject(body);
      if (this.disposed || epoch !== this.#epoch)
        throw new KernelFault("storage_unavailable");
    } finally {
      this.#opening = false;
    }
    return this.open({ projectPath: body.projectPath });
  }
  /** Native main passes selected bytes, never a renderer-controlled disk path. */
  exportSelectedMaterial(input:unknown,expectedSession:number) {
    if(!this.#kernel || this.#maintaining || expectedSession!==this.#epoch)throw new KernelApplicationFault("authority_required",["project_session_changed"]);
    return this.#kernel.exportMaterial(input,this.#capability);
  }
  exportAgentCandidate(input:unknown,expectedSession:number){
    if(!this.#kernel||!this.#runs||this.#maintaining||expectedSession!==this.#epoch)throw new KernelApplicationFault("authority_required",["project_session_changed"]);
    const v=kernelRecord(input,["runId","candidateId"]);agentId(v.runId);agentId(v.candidateId);
    const text=this.#runs.candidateText(v.runId,v.candidateId),candidate=this.#runs.repository.record(v.runId,"candidate",v.candidateId)??agentFail("relation_mismatch");
    kernelText(candidate.payload.name,128);kernelText(candidate.payload.digest,64);
    return {name:candidate.payload.name,digest:candidate.payload.digest,bytes:Buffer.from(text,"utf8")};
  }
  async intakeSelectedMaterial(input: unknown, bytes: Uint8Array, expectedSession: number) {
    const kernel = this.#kernel;
    if (!kernel || this.#readOnly || this.#maintaining || expectedSession !== this.#epoch) throw new KernelApplicationFault("authority_required", ["project_session_changed"]);
    const result = await kernel.intakeMaterial(input, this.#capability, bytes);
    if (kernel !== this.#kernel || expectedSession !== this.#epoch) throw new KernelApplicationFault("authority_required", ["project_session_changed"]);
    return result;
  }
  /** Freeze only bytes selected by the native file picker; no renderer paths. */
  async intakeSelectedManuscriptExternal(input: unknown, bytes: Uint8Array, expectedSession: number): Promise<Awaited<ReturnType<ResearchDeliberationKernel["manuscriptExternalImport"]>>> {
    const kernel = this.#kernel;
    if (!kernel || this.#readOnly || this.#maintaining || expectedSession !== this.#epoch) throw new KernelApplicationFault("authority_required", ["project_session_changed"]);
    const result = await kernel.manuscriptExternalImport(input, bytes, this.#capability);
    if (kernel !== this.#kernel || expectedSession !== this.#epoch) throw new KernelApplicationFault("authority_required", ["project_session_changed"]);
    return result;
  }
  async maintenance(input: unknown) {
    const body = kernelRecord(input, [
      "projectPath",
      "action",
      "confirmed",
      "previewHash",
      "sessionGeneration",
      "backupId",
      "confirmationNonce",
      "expectedStateBinding",
    ]);
    kernelText(body.projectPath, 4096);
    if (this.#disposed || this.#opening || this.#maintaining || this.active)
      throw new KernelFault("storage_unavailable");
    if (
      [
        "backup",
        "pre_upgrade_backup",
        "backup_status",
        "backup_restore_preview",
        "backup_restore",
        "backup_recover",
        "diagnose_project", "rescue_metadata",
      ].includes(String(body.action))
    ) {
      if (body.sessionGeneration !== this.#epoch)
        throw new KernelFault("stale_revision");
      const sessionBinding = kernelHash({ generation: this.#epoch });
      const options = { projectRoot: body.projectPath, kernelRecovery: true };
      const unwrap = <T>(result: CoreResult<T>): T => {
        if (!result.ok)
          throw Object.assign(new Error(result.error.code), {
            code: result.error.code,
            recoveryReason: result.error.recoveryReason,
          });
        return result.value;
      };
      this.#maintaining = true;
      try {
        if(body.action==="diagnose_project")return unwrap(await inspectRecoveryDiagnostics({projectRoot:body.projectPath,...(typeof body.backupId==="string"&&body.backupId?{backupId:body.backupId}:{})}));
        if(body.action==="rescue_metadata")return unwrap(await rescueProjectMetadata({projectRoot:body.projectPath,confirmed:body.confirmed===true}));
        if (body.action === "backup")
          return unwrap(await createProjectStateBackup(options));
        if (body.action === "pre_upgrade_backup")
          return unwrap(await createPreUpgradeProjectStateBackup(options));
        if (body.action === "backup_status")
          return unwrap(await inspectProjectRecovery(options));
        if (body.action === "backup_recover")
          return unwrap(
            await recoverInterruptedProjectStateRestore({
              ...options,
              confirmed: body.confirmed === true,
            }),
          );
        kernelText(body.backupId, 128);
        const input = { ...options, backupId: body.backupId, sessionBinding };
        if (body.action === "backup_restore_preview")
          return unwrap(await this.#recovery.prepare(input));
        kernelText(body.confirmationNonce, 64);
        kernelText(body.expectedStateBinding, 64);
        return unwrap(
          await this.#recovery.execute({
            ...input,
            confirmed: body.confirmed === true,
            confirmationNonce: body.confirmationNonce,
            expectedStateBinding: body.expectedStateBinding,
          }),
        );
      } finally {
        this.#maintaining = false;
      }
    }
    this.#maintaining = true;
    try {
      if (body.action === "restore_preview")
        return await previewKernelPreMigrationRestore(body.projectPath);
      if (body.action === "preview") {
        const preview = await previewKernelMigration(body.projectPath);
        return { ...preview, previewHash: kernelHash(preview) };
      }
      if (body.confirmed !== true) throw new KernelFault("authority_required");
      if (body.action === "restore") {
        kernelText(body.previewHash, 64);
        return await restoreKernelPreMigrationBackup(
          body.projectPath,
          undefined,
          body.previewHash,
        );
      }
      if (body.action === "recover")
        return await recoverKernelMigration(body.projectPath);
      if (body.action !== "migrate") throw new KernelFault("invalid_record");
      const preview = await previewKernelMigration(body.projectPath);
      if (body.previewHash !== kernelHash(preview))
        throw new KernelFault("stale_revision");
      return await migrateKernelProject({
        projectRoot: body.projectPath,
        expectedSource: {
          projectId: preview.projectId,
          sourceDatabaseHash: preview.sourceDatabaseHash,
          sourceBriefHash: preview.sourceBriefHash,
          sourceWalHash: preview.sourceWalHash,
        },
      });
    } finally {
      this.#maintaining = false;
    }
  }
  async open(input: unknown) {
    if (this.#disposed || this.#maintaining)
      throw new KernelFault("storage_unavailable");
    const body = kernelRecord(input, ["projectPath", "readOnly"]);
    kernelText(body.projectPath, 4096);
    if (body.readOnly !== undefined && typeof body.readOnly !== "boolean")
      throw new KernelFault("invalid_record");
    if (this.#opening) throw new KernelFault("storage_unavailable");
    this.#opening = true;
    const opId = ++this.#openingOpId;
    if (this.#agent || this.#analysis) {
      const before = this.#epoch;
      try { await this.quiesce(); if (this.#epoch !== before || this.disposed) throw new KernelFault("storage_unavailable"); }
      catch (error) { if (this.#openingOpId === opId) this.#opening = false; throw error; }
    }
    this.close();
    const currentEpoch = ++this.#epoch;
    let openedKernel: ResearchDeliberationKernel | undefined;
    try {
      openedKernel = await openResearchDeliberationKernel(body.projectPath, {
        ...this.options,
        readOnly: body.readOnly === true,
        resolveUser: (c) =>
          c === this.#capability &&
          !this.#disposed &&
          this.#epoch === currentEpoch
            ? { kind: "user", actorId: "local-research-owner" }
            : undefined,
      });
      if (this.disposed || this.#epoch !== currentEpoch) {
        openedKernel.close();
        openedKernel = undefined;
        throw new KernelFault("storage_unavailable");
      }
      this.#kernel = openedKernel;
      this.#projectPath = body.projectPath;
      this.#readOnly = body.readOnly === true;
      if(!this.#readOnly && openedKernel.schemaVersion>=28) {this.#runs=await openedKernel.agentRuns(this.#capability);this.#runs.recover(this.options.exclusiveLease===true);}
      return {
        projectId: this.#kernel.projectId,
        sessionGeneration: this.#epoch,
        schema: this.#kernel.schemaVersion,
        mode: "persistent_review",
        automaticSend: false,
        readOnly: this.#readOnly,
      };
    } catch (error) {
      if (openedKernel) {
        try {
          openedKernel.close();
        } catch {
          /* Preserve the original open error after best-effort handle cleanup. */
        }
      }
      throw error;
    } finally {
      if (this.#openingOpId === opId) {
        this.#opening = false;
      }
    }
  }
  async repairBrief(input: unknown) {
    if (this.#disposed || this.#maintaining)
      throw new KernelFault("storage_unavailable");
    const body = kernelRecord(input, ["projectPath", "confirmed"]);
    kernelText(body.projectPath, 4096);
    if (body.confirmed !== true) throw new KernelFault("authority_required");
    if (this.#opening) throw new KernelFault("storage_unavailable");
    this.#opening = true;
    const opId = ++this.#openingOpId;
    if (this.#agent || this.#analysis) {
      const before = this.#epoch;
      try { await this.quiesce(); if (this.#epoch !== before || this.disposed) throw new KernelFault("storage_unavailable"); }
      catch (error) { if (this.#openingOpId === opId) this.#opening = false; throw error; }
    }
    this.close();
    const currentEpoch = ++this.#epoch;
    try {
      const result = await repairMissingKernelBrief(body.projectPath);
      if (this.disposed || this.#epoch !== currentEpoch) {
        throw new KernelFault("storage_unavailable");
      }
      return result;
    } finally {
      if (this.#openingOpId === opId) {
        this.#opening = false;
      }
    }
  }
  async execute(input: unknown, requireSession = false) {
    const k = this.#kernel;
    if (!k || this.#disposed || this.#maintaining)
      throw new KernelApplicationFault("illegal_transition", [
        "kernel_project_not_open",
      ]);
    const body = kernelRecord(input, [
      "action",
      "sessionGeneration",
      "projectId",
      "reviewId",
      "expectedVersion",
      "suggestion",
      "sourceReviewId",
      "selection",
      "useProvider",
      "confirmed",
      "manifestIdentityHash",
      "payload",
      "previewHash",
      "authorityCommandId",
      "limit",
      "cursor",
      "receiptId",
      "attemptId",
      "originalAssessmentHash",
      "reason",
      "query",
      "effectKind",
      "targetKinds",
      "requestedCorrection",
      "findingIndex",
      "envelope",
      "commandId",
      "expectedRevision",
      "input",
      "trigger",
      "objectIds",
      "sourceKind",
      "sourceId",
      "planHash",
      "resume",
      "copyAction",
      "objectRef",
    ]);
    if (body.projectId !== k.projectId)
      throw new KernelFault("relation_mismatch");
    if (
      (requireSession || body.sessionGeneration !== undefined) &&
      body.sessionGeneration !== this.#epoch
    )
      throw new KernelApplicationFault("authority_required", [
        "project_session_changed",
      ]);
    const action = body.action;
    if (this.#readOnly && !(KERNEL_READ_ONLY_COMMANDS as readonly string[]).includes(typeof action === "string" ? action : ""))
      throw new KernelApplicationFault("authority_required", [
        "project_read_only",
      ]);
    const fields: Record<string, readonly string[]> = {
      backup_project:[],
      figures_sources:["input"], figures_preview:["input"], figures_save:["input"], figures_read:["input"], figures_list:["input"], figures_prepare:["input"],
      manuscripts:[], manuscript_read:["input"], manuscript_create:["input"], manuscript_save:["input"], manuscript_draft_input:["input"], manuscript_save_candidate:["input"], manuscript_prepare_adoption:["input"], manuscript_record_adoption:["input"], manuscript_check_updates:["input"], manuscript_update:["input"], manuscript_author_evidence_choices:["input"], manuscript_author_evidence_preview:["input"], manuscript_author_evidence_save:["input"], manuscript_bibliography_choices:["input"], manuscript_bibliography_preview:["input"], manuscript_bibliography_save:["input"], manuscript_handoff_preview:["input"], manuscript_export_projection:["input"],
      manuscript_external_list:["input"], manuscript_external_read:["input"], manuscript_external_compare:["input"], manuscript_external_save:["input"],
      workflow_opinions_docx_preview:["input"], workflow_opinions_docx_import:["input"],
      workflow_opinions_author_choices:["input"], workflow_opinions_author_link_preview:["input"], workflow_opinions_author_link_save:["input"], workflow_opinions_author_claim_preview:["input"], workflow_opinions_author_claim_save:["input"],
      agent_memory_proposal:["input"],
      branch_list:["input"],branch_create:["input"],branch_compare:["input"],branch_adopt:["input"],branch_abandon:["input"],
      impact_preview:["input"],impact_prepare:["input"],
      workflow_text_revision:["input"],workflow_text_revision_save:["input"],workflow_text_revision_prepare:["input"],
      reproduction_list:["input"],reproduction_read:["input"],reproduction_save:["input"],reproduction_prefill:["input"],reproduction_sources:["input"],reproduction_compare:["input"],reproduction_report:["input"],reproduction_save_report:["input"],reproduction_prepare:["input"],reproduction_export:["input"],
      workflow_ols_common_preview:["input"],workflow_ols_comparison_preview:["input"],workflow_ols_comparison_local:["input"],
      workflow_analysis_preview:["input"],workflow_results_sources:["input"],workflow_results_input:["input"],workflow_results_local:["input"],workflow_results_read:["input"],workflow_results_save:["input"],workflow_results_compare:["input"],workflow_results_prepare:["input"],
      workflow_opinions_delivery_choices:["input"],workflow_opinions_list:[],workflow_opinions_open:["input"],workflow_opinions_read:["input"],workflow_opinions_save:["input"],workflow_opinions_preview:["input"],workflow_opinions_adoptions:["input"],workflow_opinions_link_adoption:["input"],workflow_opinions_apply_reply_candidate:["input"],workflow_opinions_prepare_matrix:["input"],workflow_opinions_prepare_replies:["input"],workflow_opinions_decompose_input:["input"],workflow_opinions_reply_input:["input"],workflow_opinions_revision:["input"],workflow_opinions_revision_save:["input"],workflow_opinions_revision_prepare:["input"],workflow_opinions_revision_recover:["input"],workflow_opinions_source_preview:["input"],workflow_opinions_source_refresh:["input"],workflow_opinions_target_reanchor:["input"],workflow_opinions_review_response_basis:["input"],
      workflow_research_design_list:[],workflow_research_design_read:["input"],workflow_research_design_create:["input"],workflow_research_design_save:["input"],workflow_research_design_draft_input:["input"],workflow_research_design_save_candidate:["input"],workflow_research_design_adoption_preview:["input"],workflow_research_design_prepare_adoption:["input"],workflow_research_design_record_adoption:["input"],workflow_research_design_step_readiness:["input"],workflow_research_design_prepare_step:["input"],workflow_research_design_link_run:["input"],
      workflow_author_matrix_open:["input"],workflow_author_matrix_read:["input"],workflow_author_matrix_material:["input"],workflow_author_matrix_save:["input"],workflow_author_matrix_prepare:["input"],workflow_author_matrix_export:["input"],workflow_literature_matrix:["input"],
      workflow_register_read:["input"],workflow_register_sources:["input"],workflow_register_preview:["input"],workflow_register_mutate:["input","confirmed"],workflow_register_export:["input"],workflow_metadata_choices:["input"],workflow_metadata_selection_preview:["input"],workflow_metadata_selection_import:["input"],workflow_literature_read:["input"],workflow_literature_input:["input"],workflow_literature_save:["input"],workflow_literature_prepare:["input"],workflow_literature_claims:["input"],workflow_read:["input"],workflow_decision_preview:["input"],workflow_decide:["input","confirmed"],workflow_review:["input"],workflow_bibliography_import:["input"],workflow_bibliography_export:["input"],workflow_metadata_preview:["input"],workflow_metadata_query:["input","confirmed"],
      agent_handoff_context:[],agent_handoff_import:["input"],agent_hosts:[],agent_host_connect:["input","confirmed"],agent_host_disconnect:["input"],agent_task_control:["input"],agent_list: [], agent_options: [], agent_create:["input"],agent_preview:["input"],agent_approve:["input","confirmed"],agent_read:["input"],agent_start:["input"],agent_pause:["input"],agent_cancel:["input"],agent_revoke:["input"],agent_direction:["input","confirmed"],agent_candidate:["input"],agent_review:["input"],agent_handoff:["input","confirmed"],agent_analysis_plans:["input"],agent_analysis_preview:["input"],agent_analysis_approve:["input","confirmed"],
      enable_host_bridge: [],
      legacy_history: ["sourceKind", "limit", "cursor"],
      convert_legacy: ["sourceKind", "sourceId", "suggestion"],
      revoke_host_bridge: [],
      import_envelope: ["envelope"],
      memory: [],
      materials: [],
      material_source: ["input"],
      intake_material: ["input"],
      preview_forget_material: ["objectRef"],
      forget_material: ["commandId", "expectedRevision", "input"],
      privacy_status: [],
      privacy_copy_preview: [],
      privacy_cleanup: ["planHash", "resume", "confirmed", "copyAction"],
      recall_memory: ["trigger", "objectIds"],
      govern_memory: ["commandId", "expectedRevision", "input"],
      brief: [],
      publish_brief: [],
      memory_source: ["objectRef"],
      relationships: ["query"],
      artifact_context: ["objectRef"],
      coverage: ["reviewId", "effectKind", "targetKinds"],
      brief_conflict: ["reviewId"],
      correction_history: ["reviewId"],
      create: ["suggestion", "sourceReviewId"],
      read: ["reviewId"],
      manifest: ["reviewId"],
      list: ["limit", "cursor"],
      workspace: ["query"],
      rebuild_views: [],
      legacy_detail: ["sourceKind", "sourceId"],
      lookup: ["authorityCommandId"],
      edit: ["reviewId", "expectedVersion", "suggestion"],
      prepare_manifest: [
        "reviewId",
        "expectedVersion",
        "selection",
        "useProvider",
      ],
      confirm_manifest: [
        "reviewId",
        "expectedVersion",
        "manifestIdentityHash",
        "confirmed",
      ],
      skip_assessment: ["reviewId", "expectedVersion", "selection"],
      prepare_attempt: ["reviewId", "expectedVersion"],
      start_attempt: [
        "reviewId",
        "expectedVersion",
        "manifestIdentityHash",
        "confirmed",
      ],
      cancel_attempt: ["reviewId", "expectedVersion"],
      cancel: ["reviewId", "expectedVersion"],
      prepare_effect: ["reviewId", "expectedVersion", "payload"],
      commit: [
        "reviewId",
        "expectedVersion",
        "previewHash",
        "authorityCommandId",
        "confirmed",
      ],
      prepare_compensation: ["receiptId", "payload"],
      append_correction: [
        "requestedCorrection",
        "findingIndex",
        "reviewId",
        "expectedVersion",
        "attemptId",
        "originalAssessmentHash",
        "reason",
      ],
    };
    if (typeof action !== "string" || !Object.hasOwn(fields, action))
      throw new KernelFault("invalid_record");
    kernelRecord(body, [
      "action",
      "projectId",
      "sessionGeneration",
      ...(fields[action] ?? []),
    ]);
    if (
      ["confirm_manifest", "start_attempt", "commit"].includes(action) &&
      body.confirmed !== true
    )
      throw new KernelFault("authority_required");
    const cap = this.#capability;
    if(action==="backup_project") {
      const projectPath=this.#projectPath;
      if(!projectPath)throw new KernelFault("storage_unavailable");
      this.#maintaining=true;
      let backup:Awaited<ReturnType<typeof createProjectStateBackup>>;
      try {
        await Promise.all([this.#agent?.quiesce(),this.#analysis?.quiesce()]);
        this.close();
        backup=await createProjectStateBackup({projectRoot:projectPath,kernelRecovery:true});
      }finally{this.#maintaining=false;}
      await this.open({projectPath});
      if(!backup.ok)throw Object.assign(new Error(backup.error.code),backup.error);
      return {...backup.value,pausedForBackup:true,session:this.status()};
    }
    if(action.startsWith("reproduction_"))return k.paperReproduction(action.slice("reproduction_".length),body.input??{},cap);
    if(action.startsWith("figures_")) return k.figures(action.slice("figures_".length), body.input ?? {}, cap);
    if(action === "manuscripts") { kernelRecord(body.input ?? {}, []); return k.manuscripts(cap); }
    if(action === "workflow_opinions_docx_preview") return k.opinionDocxPreview(body.input, cap);
    if(action === "workflow_opinions_docx_import") return k.opinionDocxImport(body.input, cap);
    if(action === "manuscript_external_list") return k.manuscriptExternalList(body.input, cap);
    if(action === "manuscript_external_read") return k.manuscriptExternalRead(body.input, cap);
    if(action === "manuscript_external_compare") return k.manuscriptExternalCompare(body.input, cap);
    if(action === "manuscript_external_save") return k.manuscriptExternalSave(body.input, cap);
    if(action === "manuscript_read") return k.manuscriptRead(body.input, cap);
    if(action === "manuscript_create") return k.manuscriptCreate(body.input, cap);
    if(action === "manuscript_save") return k.manuscriptSave(body.input, cap);
    if(action === "manuscript_draft_input") return k.manuscriptDraftInput(body.input, cap);
    if(action === "manuscript_save_candidate") return k.manuscriptSaveCandidate(body.input, cap);
    if(action === "manuscript_prepare_adoption") return k.manuscriptPrepareAdoption(body.input, cap);
    if(action === "manuscript_record_adoption") return k.manuscriptRecordAdoption(body.input, cap);
    if(action === "manuscript_check_updates") return k.manuscriptCheckUpdates(body.input, cap);
    if(action === "manuscript_update") return k.manuscriptUpdate(body.input, cap);
    if(action === "manuscript_author_evidence_choices") return k.manuscriptAuthorEvidenceChoices(body.input, cap);
    if(action === "manuscript_author_evidence_preview") return k.manuscriptAuthorEvidencePreview(body.input, cap);
    if(action === "manuscript_author_evidence_save") return k.manuscriptAuthorEvidenceSave(body.input, cap);
    if(action === "manuscript_bibliography_choices") return k.manuscriptBibliographyChoices(body.input, cap);
    if(action === "manuscript_bibliography_preview") return k.manuscriptBibliographyPreview(body.input, cap);
    if(action === "manuscript_bibliography_save") return k.manuscriptBibliographySave(body.input, cap);
    if(action === "manuscript_handoff_preview") return k.manuscriptHandoffPreview(body.input, cap);
    if(action === "manuscript_export_projection") return k.manuscriptExportProjection(body.input, cap);
    if(typeof action==="string" && action.startsWith("workflow_")) {
      if(action==="workflow_register_read")return k.literatureRegisterRead(body.input,cap);
      if(action==="workflow_author_matrix_open")return k.authorMatrixRead("open",body.input,cap);
      if(action==="workflow_author_matrix_read")return k.authorMatrixRead("read",body.input,cap);
      if(action==="workflow_author_matrix_material")return k.authorMatrixRead("material",body.input,cap);
      if(action==="workflow_author_matrix_save")return k.saveAuthorMatrix(body.input,cap);
      if(action==="workflow_author_matrix_prepare")return k.prepareAuthorMatrix(body.input,cap);
      if(action==="workflow_author_matrix_export")return k.exportAuthorMatrix(body.input,cap);
      if(action==="workflow_register_sources")return k.literatureRegisterSources(body.input,cap);
      if(action==="workflow_register_preview")return k.literatureRegisterPreview(body.input,cap);
      if(action==="workflow_register_mutate"){if(body.confirmed!==true)agentFail("authority_required");return k.literatureRegisterMutate(body.input,cap);}
      if(action==="workflow_register_export")return k.literatureRegisterExport(body.input,cap);
      if(action==="workflow_metadata_choices")return bibliographyMetadataChoices(k,cap,body.input);
      if(action==="workflow_metadata_selection_preview")return previewBibliographyMetadataSelection(k,cap,body.input);
      if(action==="workflow_metadata_selection_import")return importBibliographyMetadataSelection(k,cap,body.input);
      if(action==="workflow_bibliography_import") {
        const v=kernelRecord(body.input,["format","text","requestId","previousMaterial"]);kernelText(v.text,2097152);agentId(v.requestId);
        let existing:ReturnType<typeof parseBibliographyEntry>[]=[],derivedFromCandidateIds:string[]=[];
        if(v.previousMaterial!==null&&v.previousMaterial!==undefined){const source=k.readMaterialSource(v.previousMaterial,cap),bundle=kernelRecord(JSON.parse(source.text),["schemaVersion","entries","addedIds","conflicts","inputDigest","totalImported"]);if(!Array.isArray(bundle.entries))agentFail("invalid_record");existing=bundle.entries.map(parseBibliographyEntry);derivedFromCandidateIds=[source.material.candidateId];}
        const imported=importBibliography(v.format as BibliographyFormat,v.text,existing),candidate=await k.intakeMaterial({requestId:v.requestId,name:"书目记录.json",mode:"text",text:JSON.stringify(imported),...(derivedFromCandidateIds.length?{derivedFromCandidateIds}:{})},cap);
        return {candidateId:candidate.id,name:candidate.material.name,entries:imported.entries.slice(0,20),totalImported:imported.totalImported,totalEntries:imported.entries.length,conflicts:imported.conflicts,shown:Math.min(20,imported.entries.length)};
      }
      if(action==="workflow_bibliography_export") {
        const v=kernelRecord(body.input,["candidateId","artifactId","revisionId","format","requestId"]);agentId(v.requestId);
        const source=k.readMaterialSource(v.candidateId?{candidateId:v.candidateId}:{artifactId:v.artifactId,revisionId:v.revisionId},cap),bundle=kernelRecord(JSON.parse(source.text),["schemaVersion","entries","addedIds","conflicts","inputDigest","totalImported"]);
        if(!Array.isArray(bundle.entries))agentFail("invalid_record");const entries=bundle.entries.map(parseBibliographyEntry),text=exportBibliography(v.format as BibliographyFormat,entries),extension=v.format==="bibtex"?"bib":v.format==="ris"?"ris":"json";
        const candidate=await k.intakeMaterial({requestId:v.requestId,name:`references.${extension}`,mode:"text",text,derivedFromCandidateIds:[source.material.candidateId]},cap);return {candidateId:candidate.id,name:candidate.material.name,totalEntries:entries.length};
      }
      if(action==="workflow_metadata_preview"||action==="workflow_metadata_query") {
        const v=kernelRecord(body.input,["capability","query","enabled","requestId"]),prepared=prepareBibliographyMetadataQuery(v.capability as BibliographyMetadataCapability,v.query as BibliographyMetadataQuery);
        if(action==="workflow_metadata_preview")return prepared;
        if(body.confirmed!==true||v.enabled!==true)agentFail("authority_required");agentId(v.requestId);
        const requestKey=`metadata:${kernelHash(v.requestId)}`,key=`${k.projectId}:${requestKey}`,epoch=this.#epoch;
        const current=metadataQueries.get(key);
        if(current){if(current.queryDigest!==prepared.queryDigest)throw new KernelFault("idempotency_conflict");return current.pending;}
        const assertSession=()=>{if(this.#kernel!==k||this.#epoch!==epoch||this.#disposed)throw new KernelApplicationFault("authority_required",["project_session_changed"]);};
        const pending=Promise.resolve().then(async()=>{
          assertSession();
          const expectedIntent={schemaVersion:"1.0.0",kind:"bibliography_metadata_query",state:"prepared",requestId:v.requestId,queryDigest:prepared.queryDigest,prepared};
          const priorIntent=k.materialCandidateByRequest(`${requestKey}:intent`,cap),priorResult=k.materialCandidateByRequest(`${requestKey}:result`,cap);
          if(priorIntent){
            const intent=JSON.parse(k.readMaterialSource({candidateId:priorIntent.id},cap).text) as unknown;
            if(kernelHash(intent)!==kernelHash(expectedIntent))throw new KernelFault("idempotency_conflict");
          }
          if(priorResult){
            if(!priorIntent||kernelHash(priorResult.material.derivedFromCandidateIds)!==kernelHash([priorIntent.id]))throw new KernelFault("corrupt_state");
            const result=kernelRecord(JSON.parse(k.readMaterialSource({candidateId:priorResult.id},cap).text),["schemaVersion","capability","status","retrievedAt","query","queryDigest","recipient","items","clues","totalRecords","returnedRecords","unprocessedRecords","absenceDoesNotProveNoCorrection","fullTextRead","failureCode","responseDigest"]);
            if(result.queryDigest!==prepared.queryDigest)throw new KernelFault("idempotency_conflict");
            if(result.schemaVersion!=="1.0.0"||result.capability!==prepared.capability||result.recipient!==prepared.recipient||kernelHash(result.query)!==kernelHash(prepared.query)||!["metadata_found","clue_found","no_record","query_failed"].includes(String(result.status))||result.fullTextRead!==false||result.absenceDoesNotProveNoCorrection!==true||!Array.isArray(result.items)||!Array.isArray(result.clues))throw new KernelFault("corrupt_state");
            return {candidateId:priorResult.id,result};
          }
          if(priorIntent)return {candidateId:priorIntent.id,result:{schemaVersion:"1.0.0",status:"query_uncertain",queryDigest:prepared.queryDigest,capability:prepared.capability,query:prepared.query,recipient:prepared.recipient,fullTextRead:false,absenceDoesNotProveNoCorrection:true}};
          const intent=await k.intakeMaterial({requestId:`${requestKey}:intent`,name:"文献元数据查询意图.json",mode:"text",text:JSON.stringify(expectedIntent)},cap);
          assertSession();
          const result=await queryBibliographyMetadata({enabled:true,capability:prepared.capability,query:prepared.query,authorization:{confirmed:true,recipient:prepared.recipient,purpose:"bibliography_metadata",queryDigest:prepared.queryDigest}});
          assertSession();
          const candidate=await k.intakeMaterial({requestId:`${requestKey}:result`,name:"文献元数据查询.json",mode:"text",text:JSON.stringify(result),derivedFromCandidateIds:[intent.id]},cap);
          assertSession();
          return {candidateId:candidate.id,result};
        });
        metadataQueries.set(key,{queryDigest:prepared.queryDigest,pending});
        try{return await pending;}finally{if(metadataQueries.get(key)?.pending===pending)metadataQueries.delete(key);}
      }
      if(action==="workflow_analysis_preview")return k.previewAnalysisPreparation(body.input,cap);
      if(action==="workflow_results_sources")return k.resultsSources(body.input,cap);
      if(action==="workflow_ols_common_preview")return k.previewOlsCommonSample(body.input,cap);
      if(action==="workflow_ols_comparison_preview")return k.previewOlsComparison(body.input,cap);
      if(action==="workflow_ols_comparison_local")return k.createLocalOlsComparison(body.input,cap);
      if(action==="workflow_results_input")return k.resultsInput(body.input,cap);
      if(action==="workflow_results_local")return k.createLocalResults(body.input,cap);
      if(action==="workflow_results_read")return k.resultsRead(body.input,cap);
      if(action==="workflow_results_save")return k.saveResults(body.input,cap);
      if(action==="workflow_results_compare")return k.compareResults(body.input,cap);
      if(action==="workflow_results_prepare")return k.prepareResults(body.input,cap);
      if(action==="workflow_literature_read")return k.literatureRead(body.input,cap);
      if(action==="workflow_literature_matrix")return k.literatureMatrix(body.input,cap);
      if(action==="workflow_literature_input")return k.literatureInput(body.input,cap);
      if(action==="workflow_literature_save")return k.saveLiterature(body.input,cap);
      if(action==="workflow_literature_prepare")return k.prepareLiterature(body.input,cap);
      if(action==="workflow_literature_claims")return k.literatureClaims(body.input,cap);
      if(action==="workflow_text_revision")return k.claimRevision(body.input,cap);
      if(action==="workflow_text_revision_save")return k.saveClaimRevision(body.input,cap);
      if(action==="workflow_text_revision_prepare")return k.prepareClaimRevision(body.input,cap);
      if(action==="workflow_opinions_list"){kernelRecord(body.input??{},[]);return k.opinionList(cap);}
      if(action==="workflow_opinions_author_choices")return k.opinionAuthorChoices(body.input,cap);
      if(action==="workflow_opinions_author_link_preview")return k.opinionAuthorLinkPreview(body.input,cap);
      if(action==="workflow_opinions_author_link_save")return k.opinionAuthorLinkSave(body.input,cap);
      if(action==="workflow_opinions_author_claim_preview")return k.opinionAuthorClaimPreview(body.input,cap);
      if(action==="workflow_opinions_author_claim_save")return k.opinionAuthorClaimSave(body.input,cap);
      if(action==="workflow_opinions_open")return k.opinionOpen(body.input,cap);
      if(action==="workflow_opinions_read")return k.opinionRead(body.input,cap);
      if(action==="workflow_opinions_save")return k.opinionSave(body.input,cap);
      if(action==="workflow_opinions_preview")return k.opinionPreview(body.input,cap);
      if(action==="workflow_opinions_delivery_choices")return k.opinionDeliveryChoices(body.input,cap);
      if(action==="workflow_opinions_adoptions")return k.opinionAdoptions(body.input,cap);
      if(action==="workflow_opinions_link_adoption")return k.linkOpinionAdoption(body.input,cap);
      if(action==="workflow_opinions_apply_reply_candidate")return k.applyOpinionReplyCandidate(body.input,cap);
      if(action==="workflow_opinions_decompose_input")return k.opinionDecomposeInput(body.input,cap);
      if(action==="workflow_opinions_reply_input")return k.opinionReplyInput(body.input,cap);
      if(action==="workflow_opinions_prepare_matrix")return k.prepareOpinionMatrix(body.input,cap);
      if(action==="workflow_opinions_prepare_replies")return k.prepareOpinionReplies(body.input,cap);
      if(action==="workflow_opinions_revision")return k.opinionRevision(body.input,cap);
      if(action==="workflow_opinions_revision_save")return k.saveOpinionRevision(body.input,cap);
      if(action==="workflow_opinions_revision_prepare")return k.prepareOpinionRevision(body.input,cap);
      if(action==="workflow_opinions_revision_recover")return k.recoverOpinionRevisionLink(body.input,cap);
      if(action==="workflow_opinions_source_preview")return k.opinionSourcePreview(body.input,cap);
      if(action==="workflow_opinions_source_refresh")return k.opinionSourceRefresh(body.input,cap);
      if(action==="workflow_opinions_target_reanchor")return k.opinionTargetReanchor(body.input,cap);
      if(action==="workflow_opinions_review_response_basis")return k.opinionReviewResponseBasis(body.input,cap);
      if(action==="workflow_research_design_list"){kernelRecord(body.input??{},[]);return k.researchDesignList(cap);}
      if(action==="workflow_research_design_read")return k.researchDesignRead(body.input,cap);
      if(action==="workflow_research_design_create")return k.researchDesignCreate(body.input,cap);
      if(action==="workflow_research_design_save")return k.researchDesignSave(body.input,cap);
      if(action==="workflow_research_design_draft_input")return k.researchDesignDraftInput(body.input,cap);
      if(action==="workflow_research_design_save_candidate")return k.researchDesignSaveCandidate(body.input,cap);
      if(action==="workflow_research_design_adoption_preview")return k.researchDesignAdoptionPreview(body.input,cap);
      if(action==="workflow_research_design_prepare_adoption")return k.researchDesignPrepareAdoption(body.input,cap);
      if(action==="workflow_research_design_record_adoption")return k.researchDesignRecordAdoption(body.input,cap);
      if(action==="workflow_research_design_step_readiness")return k.researchDesignStepReadiness(body.input,cap);
      if(action==="workflow_research_design_prepare_step")return k.researchDesignPrepareStep(body.input,cap);
      if(action==="workflow_research_design_link_run")return k.researchDesignLinkRun(body.input,cap);
      const runs=this.#runs??=await k.agentRuns(cap);
      if(action==="workflow_decision_preview")return runs.workflowDecisionPreview(body.input);
      if(action==="workflow_decide"){if(body.confirmed!==true)agentFail("authority_required");return runs.workflowDecide(body.input,"local-research-owner");}
      const v=kernelRecord(body.input,action==="workflow_read"?["runId","offset","limit"]:["runId","candidateId","rowIds","part"]);agentId(v.runId);
      if(action==="workflow_read")return runs.workflowRead(v.runId,Number(v.offset??0),Number(v.limit??20));
      agentId(v.candidateId);const selected=runs.workflowSelection(v.runId,v.candidateId,v.rowIds,v.part),key=kernelHash({rows:v.rowIds,part:v.part});
      const selections=selected.c.payload.reviewSelections as Record<string,string>|undefined;
      if(selections?.[key])return k.readReview(selections[key],cap).review;
      const legacyEnvelope={schemaVersion:"1.0.0",projectId:k.projectId,suggestion:JSON.stringify({identity:selected.identity,part:v.part,selected:selected.selected,adoptionStatus:"pending_user_review"}),source:{kind:"host",hostId:runs.candidateHostId(v.runId,v.candidateId),invocationId:`workflow:${key}`},createdAt:selected.c.createdAt};
      // Preserve a historical import-before-link interruption only when the
      // complete envelope belongs to this exact run and candidate selection.
      const legacyStatus=k.hostDraftStatus(`agent:${v.runId}`,legacyEnvelope.source.invocationId);
      if(legacyStatus){
        const prior=k.readReview(legacyStatus.reviewId,cap).review;
        if(prior.intake?.envelope.envelopeHash===kernelHash(legacyEnvelope)){
          runs.linkWorkflowReview(v.runId,v.candidateId,key,prior.id);return prior;
        }
      }
      // Row IDs are local to a workflow result, not globally unique Host calls.
      const invocationKey=kernelHash({runId:v.runId,candidateId:v.candidateId,selection:key});
      const envelope={...legacyEnvelope,source:{...legacyEnvelope.source,invocationId:`workflow:${invocationKey}`}};
      const review=k.importReviewEnvelope({...envelope,envelopeHash:kernelHash(envelope)},`agent:${v.runId}`);runs.linkWorkflowReview(v.runId,v.candidateId,key,review.id);return review;
    }
    if(action==="impact_preview"||action==="impact_prepare"){if(!this.#readOnly)this.#runs??=await k.agentRuns(cap);return action==="impact_preview"?k.researchImpact(body.input,cap):k.prepareIncrementalResearch(body.input,cap);}
    if(typeof action==="string" && action.startsWith("branch_")) {
      if(!this.#readOnly)this.#runs??=await k.agentRuns(cap);
      if(action==="branch_list"){kernelRecord(body.input??{},[]);return k.researchBranches(cap);}
      if(action==="branch_create")return k.createResearchBranch(body.input,cap);
      if(action==="branch_compare")return k.compareResearchBranch(body.input,cap);
      if(action==="branch_adopt")return k.prepareBranchAdoption(body.input,cap);
      if(action==="branch_abandon")return k.abandonResearchBranch(body.input,cap);
    }
    if(typeof action==="string" && action.startsWith("agent_")) {
      if(action==="agent_handoff_context")return this.#bridge.taskContext();
      if(action==="agent_handoff_import")return this.#bridge.submitTask(body.input);
      if(action==="agent_hosts")return this.#hosts.discover();
      if(action==="agent_host_connect"){if(body.confirmed!==true)agentFail("authority_required");return this.#hosts.connect(body.input);}
      if(action==="agent_host_disconnect"){const v=kernelRecord(body.input,["product"]);kernelText(v.product,40);return this.#hosts.disconnect(v.product as HostProduct);}
      if(action==="agent_options")return {provider:this.options.agentTransport?await this.options.agentTransport.identity():null,budget:AGENT_DEFAULT_BUDGET,toolLimits:AGENT_TOOL_LIMITS,tools:AGENT_TOOLS,capabilities:new PiRuntimeAdapter().describeCapabilities()};
      if(action==="agent_list"&&!this.#runs&&k.schemaVersion<28)return [];
      const runs=this.#runs??=await k.agentRuns(cap);
      if(action==="agent_list")return runs.list();
      if(action==="agent_create") {
        const v=kernelRecord(body.input,["requestId","goal","materials","budget","validUntil","collaboration","workflow","context","designOrigin","reproductionOrigin","hostProduct","managedPi","analysis","teamAnalysis"]),workflow=v.workflow===undefined?undefined:parseWorkflowInput(v.workflow),local=workflow?.kind==="analysis",teamAnalysis=v.teamAnalysis===true;
        if (["evidence_matrix", "literature_draft", "results_draft", "opinion_decompose", "opinion_reply", "design_draft", "manuscript_draft"].includes(workflow?.kind ?? "") && (v.hostProduct !== "pi-cli" || !v.managedPi)) agentFail("permission_denied");
        const host = v.hostProduct === undefined ? undefined : await this.#hosts.selection(v.hostProduct as HostProduct);
        const managedSingleAgentWorkflow = ["claim_check", "screening", "evidence_matrix", "literature_draft", "results_draft", "opinion_decompose", "opinion_reply", "design_draft", "manuscript_draft"].includes(workflow?.kind ?? "");
        if (v.managedPi !== undefined && workflow && (!managedSingleAgentWorkflow || (v.collaboration && (v.collaboration as {mode?:string}).mode !== "single"))) agentFail("permission_denied");
        if (v.managedPi !== undefined && workflow && (host?.product !== "pi-cli" || host.version !== "0.99.1" || host.execution?.boundary !== "windows_lpac_brokered_v1")) agentFail("host_capability_missing");
        if (host && (local || (v.collaboration && (v.collaboration as {mode?:string}).mode !== "single" && !(v.managedPi && host.product === "pi-cli" && host.version === "0.99.1" && host.execution?.boundary === "windows_lpac_brokered_v1")))) agentFail("host_capability_missing");
        if(!local&&!host&&!this.options.agentTransport)agentFail("provider_unavailable");
        if (v.analysis !== undefined && (v.analysis !== true || !v.managedPi || host?.product !== "pi-cli" || (v.collaboration && (v.collaboration as {mode?:string}).mode !== "single"))) agentFail("permission_denied");
        if (v.teamAnalysis !== undefined && typeof v.teamAnalysis !== "boolean") agentFail("permission_denied");
        if (teamAnalysis && (v.analysis === true || !v.managedPi || host?.product !== "pi-cli" || host.version !== "0.99.1" || host.execution?.boundary !== "windows_lpac_brokered_v1" || !v.collaboration || (v.collaboration as {mode?:string}).mode === "single")) agentFail("permission_denied");
        const workflowTools = workflow?.kind === "design_draft" ? ["read_source", "save_candidate"]
          : workflow?.kind === "results_draft" ? ["save_candidate", ...RESULTS_TOOLS]
          : workflow?.kind === "opinion_decompose" ? ["read_source", "save_candidate"]
          : workflow?.kind === "opinion_reply" ? ["read_source", "save_candidate", ...((workflow.config.selectedResults as unknown[]).length ? RESULTS_TOOLS : [])]
          : workflow?.kind === "manuscript_draft" ? [...((workflow.config.selectedSources as unknown[]).length ? ["read_source"] : []), ...((workflow.config.selectedResults as unknown[]).length ? RESULTS_TOOLS : []), "save_candidate"]
          : undefined;
        return runs.create({requestId:v.requestId,projectSessionId:`session:${this.#epoch}`,goal:v.goal,scope:{...(host?{host}:{}),...(v.managedPi?{managedPi:v.managedPi}:{}),materials:v.materials,tools:workflowTools??(v.analysis?[...AGENT_TOOLS,...ANALYSIS_AGENT_TOOLS]:teamAnalysis?[...AGENT_TOOLS,...TEAM_TOOLS,...ANALYSIS_AGENT_TOOLS]:v.collaboration?[...AGENT_TOOLS,...TEAM_TOOLS]:AGENT_TOOLS),...(v.collaboration?{collaboration:v.collaboration}:{}),...(workflow?{workflow}:{}),...(v.context?{context:v.context}:{}),...(v.designOrigin?{designOrigin:v.designOrigin}:{}),...(v.reproductionOrigin?{reproductionOrigin:v.reproductionOrigin}:{}),toolLimits:workflow||v.analysis||teamAnalysis?WORKFLOW_TOOL_LIMITS:AGENT_TOOL_LIMITS,provider:local?LOCAL_ANALYSIS_PROVIDER:host?{...LOCAL_ANALYSIS_PROVIDER,model:`external-host:${host.product}`,locality:"external",timeoutMs:60000}:await (this.options.agentTransport??agentFail("provider_unavailable")).identity(),candidateRootHandle:"managed-candidates",budget:v.budget,validUntil:v.validUntil}});
      }
      if(action==="agent_memory_proposal"){const v=kernelRecord(body.input,["runId","candidateId"]);agentId(v.runId);agentId(v.candidateId);return runs.memoryProposal(v.runId,v.candidateId);}
      const fields=action==="agent_analysis_preview"?["runId","planId"]:action==="agent_analysis_approve"?["runId","planId","planDigest"]:action==="agent_task_control"?["runId","taskId","operation","priority"]:action==="agent_read"?["runId","before"]:action==="agent_handoff"?["runId","hostSessionId","hostProduct"]:action==="agent_direction"?["runId","expectedGoalRevision","goal","scope","messageId"]:action==="agent_approve"?["runId","expectedRevision"]:action==="agent_candidate"?["runId","candidateId","offset","limit"]:action==="agent_review"?["runId","candidateId"]:["runId"];
      const v=kernelRecord(body.input,fields);agentId(v.runId);const run=runs.read(v.runId);
      if(action==="agent_analysis_plans")return analysisPlansForApplication(runs,run.id);
      if(action==="agent_analysis_preview")return {plan:runs.readAnalysisPlan(run.id,String(v.planId)),planDigest:kernelHash(runs.readAnalysisPlan(run.id,String(v.planId)))};
      if(action==="agent_analysis_approve"){if(body.confirmed!==true)agentFail("authority_required");return runs.approveAnalysis(run.id,String(v.planId),String(v.planDigest),"local-research-owner");}
      if(action==="agent_read"){if(v.before!==undefined)kernelInteger(v.before);return runs.inspect(run.id,v.before);}
      if(action==="agent_preview") {runs.verifyScope(run.scope);if(run.scope.host)await this.#hosts.assertSelection(run.scope.host);const plan=analysisPlan(runs,run.id);const isolation=run.scope.workflow?.kind==="analysis"&&run.scope.workflow.config.backend==="isolated_python"?await probeAnalysisIsolation():null;return {run:{id:run.id,goal:run.goal,goalRevision:run.goalRevision,grantRevision:run.grantRevision,revocationEpoch:run.revocationEpoch,scope:run.scope,status:run.status,forgotten:run.forgotten},provider:run.scope.workflow?.kind==="analysis"?null:run.scope.host?run.scope.provider:this.options.agentTransport?await this.options.agentTransport.identity():null,analysisPlan:plan&&isolation?{...plan,localProbe:isolation}:plan,outboundRequest:windowsPiOutboundPreview(runs,run.id),capabilities:this.runtimeFor(run).describeCapabilities()};}
      if(action==="agent_handoff"){if(body.confirmed!==true)agentFail("authority_required");agentId(v.hostSessionId);if(v.hostProduct!==undefined)agentId(v.hostProduct);this.#bridge.close();return this.#bridge.enable(new TaskHandoff(runs,run.id,v.hostSessionId,v.hostProduct));}
      if(action==="agent_approve") {if(body.confirmed!==true)agentFail("authority_required");kernelInteger(v.expectedRevision);if(run.scope.host)await this.#hosts.assertSelection(run.scope.host);if(!run.scope.host&&run.scope.workflow?.kind!=="analysis"&&(!this.options.agentTransport||kernelHash(await this.options.agentTransport.identity())!==kernelHash(run.scope.provider)))agentFail("configuration_changed");const outbound=windowsPiOutboundPreview(runs,run.id);return runs.approve(run.id,v.expectedRevision,"local-research-owner",outbound?kernelHash(outbound.body):undefined);}
      if(action==="agent_direction") {if(body.confirmed!==true)agentFail("authority_required");kernelInteger(v.expectedGoalRevision);kernelText(v.goal,8192);agentId(v.messageId);const result=runs.direction(run.id,v.expectedGoalRevision,v.goal,v.scope,"local-research-owner",v.messageId);this.#agent?.interruptForDirection(run.id);return result;}
      if(action==="agent_candidate"){agentId(v.candidateId);return runs.candidatePage(run.id,v.candidateId,Number(v.offset??0),Number(v.limit??6000));}
      if(action==="agent_review") {
        agentId(v.candidateId);const candidate=runs.repository.record(run.id,"candidate",v.candidateId)??agentFail("relation_mismatch");
        if(candidate.goalRevision!==run.goalRevision||run.forgotten)agentFail("direction_stale");
        if(candidate.payload.reviewId){agentId(candidate.payload.reviewId);return k.readReview(candidate.payload.reviewId,cap).review;}
        const text=runs.candidateText(run.id,candidate.id);
        // The existing HostDraftBridge intake remains the only external-candidate draft path.
        const legacyEnvelope={schemaVersion:"1.0.0",projectId:k.projectId,suggestion:text,source:{kind:"host",hostId:runs.candidateHostId(run.id,candidate.id),invocationId:candidate.id},createdAt:candidate.createdAt};
        const legacyStatus=k.hostDraftStatus(`agent:${run.id}`,legacyEnvelope.source.invocationId);
        if(legacyStatus){
          const prior=k.readReview(legacyStatus.reviewId,cap).review;
          if(prior.intake?.envelope.envelopeHash===kernelHash(legacyEnvelope)){
            runs.linkReview(run.id,candidate.id,prior.id);return prior;
          }
        }
        // Candidate IDs may repeat across runs, so only reuse an import identity scoped to this run.
        const envelope={...legacyEnvelope,source:{...legacyEnvelope.source,invocationId:`agent-review:${kernelHash({runId:run.id,candidateId:candidate.id})}`}};
        const review=k.importReviewEnvelope({...envelope,envelopeHash:kernelHash(envelope)},`agent:${run.id}`);
        runs.linkReview(run.id,candidate.id,review.id);return review;
      }
      if(run.scope.workflow?.kind==="analysis") {const service=this.#analysis??=new AnalysisJobService(runs);if(action==="agent_start")return service.start(run.id);if(action==="agent_pause"||action==="agent_cancel"||action==="agent_revoke")return service.stop(run.id,action==="agent_pause"?"pause":action==="agent_cancel"?"cancel":"revoke");agentFail("permission_denied");}
      if(!run.scope.host&&!this.options.agentTransport)agentFail("provider_unavailable");
      const service=this.#agent??=new AgentRunService(runs,{
        identity:()=>{if(!this.options.agentTransport)agentFail("provider_unavailable");return this.options.agentTransport.identity();},
        send:(...args)=>{if(!this.options.agentTransport)agentFail("provider_unavailable");return this.options.agentTransport.send(...args);},
      },selected=>this.runtimeFor(selected));
      if(action==="agent_task_control"){agentId(v.taskId);if(!["pause","resume","priority"].includes(String(v.operation)))agentFail("invalid_record");return service.controlTask(run.id,v.taskId,v.operation as "pause"|"resume"|"priority",Number(v.priority??0));}
      if(action==="agent_start")return service.start(run.id);
      if(action==="agent_pause")return service.stop(run.id,"pause");
      if(action==="agent_cancel")return service.stop(run.id,"cancel");
      if(action==="agent_revoke")return service.stop(run.id,"revoke");
      agentFail("invalid_record");
    }
    if (action === "materials") return k.materials(cap);
    if (action === "material_source") return k.readMaterialSource(body.input, cap);
    if (action === "intake_material") return k.intakeMaterial(body.input, cap);
    if (action === "preview_forget_material") { const ref=kernelRecord(body.objectRef,["id"]);kernelText(ref.id,160);return k.previewForgetMaterial(ref.id,cap); }
    if (action === "forget_material") { kernelText(body.commandId,160);kernelInteger(body.expectedRevision);return k.forgetMaterial(body.commandId,body.expectedRevision,body.input,cap); }
    if (action === "workspace") return k.workspace(body.query, cap);
    if (action === "legacy_detail") {
      kernelText(body.sourceKind, 80);
      kernelText(body.sourceId, 160);
      return k.legacyDetail(body.sourceKind, body.sourceId, cap);
    }
    if (action === "legacy_history") {
      kernelText(body.sourceKind, 80);
      kernelInteger(body.limit);
      if (body.cursor !== undefined) kernelText(body.cursor, 160);
      return k.legacyHistory(
        body.sourceKind,
        { limit: body.limit, ...(body.cursor ? { cursor: body.cursor } : {}) },
        cap,
      );
    }
    if (action === "convert_legacy") {
      kernelText(body.sourceKind, 80);
      kernelText(body.sourceId, 160);
      kernelText(body.suggestion, 65536);
      return k.convertLegacy(
        body.sourceKind,
        body.sourceId,
        body.suggestion,
        cap,
      );
    }
    if (action === "rebuild_views") return k.rebuildWorkspace(cap);
    if (action === "enable_host_bridge") return this.#bridge.enable();
    if (action === "revoke_host_bridge") {
      this.#bridge.close();
      return { revoked: true };
    }
    if (action === "import_envelope")
      return k.importReviewEnvelope(body.envelope, "local-user-import");
    if (action === "memory") return k.memory(cap);
    if (action === "privacy_status") return k.privacyStatus(cap);
    if (action === "privacy_copy_preview") return k.privacyCopyPreview(cap);
    if (action === "privacy_cleanup") {
      if (body.confirmed !== true || typeof body.resume !== "boolean")
        throw new KernelFault("authority_required");
      if (
        body.copyAction !== undefined &&
        body.copyAction !== "delete" &&
        body.copyAction !== "retire"
      )
        throw new KernelFault("invalid_record");
      kernelText(body.planHash, 64);
      return k.cleanupPrivacy(body.planHash, body.resume, cap, body.copyAction);
    }
    if (action === "recall_memory") {
      kernelText(body.trigger, 80);
      if (
        !Array.isArray(body.objectIds) ||
        body.objectIds.length > 100 ||
        body.objectIds.some((v) => typeof v !== "string")
      )
        throw new KernelFault("invalid_record");
      return k.recallMemory(body.trigger, body.objectIds, cap);
    }
    if (action === "govern_memory") {
      kernelText(body.commandId, 160);
      kernelInteger(body.expectedRevision);
      return k.governMemory(
        body.commandId,
        body.expectedRevision,
        body.input,
        cap,
      );
    }
    if (action === "correction_history") {
      kernelText(body.reviewId, 160);
      return k.correctionHistory(body.reviewId, cap);
    }
    if (action === "brief") return k.brief(cap);
    if (action === "publish_brief") return k.publishBrief(cap);
    if (action === "memory_source") return k.memorySource(body.objectRef, cap);
    if (action === "relationships") return k.relationships(body.query, cap);
    if (action === "artifact_context")
      return k.artifactContext(body.objectRef, cap);
    if (action === "coverage") {
      kernelText(body.reviewId, 160);
      if (
        !Array.isArray(body.targetKinds) ||
        body.targetKinds.some((t) => typeof t !== "string")
      )
        throw new KernelFault("invalid_record");
      return k.coverage(
        body.reviewId,
        body.effectKind as Parameters<typeof k.coverage>[1],
        body.targetKinds,
        cap,
      );
    }
    if (action === "brief_conflict") {
      kernelText(body.reviewId, 160);
      return k.briefConflict(body.reviewId, cap);
    }
    if (action === "prepare_compensation") {
      kernelText(body.receiptId, 160);
      return k.prepareCompensation(body.receiptId, body.payload, cap);
    }
    if (action === "create") {
      kernelText(body.suggestion, 65_536);
      if (body.sourceReviewId !== undefined)
        kernelText(body.sourceReviewId, 160);
      return k.createReview(body.suggestion, cap, body.sourceReviewId);
    }
    if (action === "list") {
      kernelInteger(body.limit);
      if (body.cursor !== undefined) kernelText(body.cursor, 8192);
      return k.list(cap, {
        limit: body.limit,
        ...(body.cursor ? { cursor: body.cursor } : {}),
      });
    }
    if (action === "lookup") {
      kernelText(body.authorityCommandId, 160);
      return k.lookupCommand(body.authorityCommandId, cap) ?? null;
    }
    kernelText(body.reviewId, 160);
    const id = body.reviewId;
    if (action === "read") return k.readReview(id, cap);
    if (action === "manifest") return k.inspectManifest(id, cap) ?? null;
    kernelInteger(body.expectedVersion);
    const version = body.expectedVersion;
    if (action === "append_correction") {
      kernelText(body.attemptId, 160);
      kernelText(body.originalAssessmentHash, 64);
      kernelText(body.reason, 8192);
      return k.appendCorrection(
        id,
        version,
        body.attemptId,
        body.originalAssessmentHash,
        body.reason,
        cap,
        {
          requestedCorrection: (body.requestedCorrection ??
            "qualify") as "qualify",
          ...(body.findingIndex === undefined
            ? {}
            : { findingIndex: body.findingIndex as number }),
        },
      );
    }
    if (action === "edit") {
      kernelText(body.suggestion, 65_536);
      return k.edit(id, version, body.suggestion, cap);
    }
    if (action === "prepare_manifest") {
      if (typeof body.useProvider !== "boolean")
        throw new KernelFault("invalid_record");
      const selection = kernelRecord(body.selection, [
        "coverageScope",
        "evidenceIds",
        "issueIds",
        "memory",
      ]);
      return k.prepareManifest(id, version, selection, body.useProvider, cap);
    }
    if (action === "skip_assessment")
      return k.skipAssessment(
        id,
        version,
        cap,
        body.selection === undefined
          ? undefined
          : kernelRecord(body.selection, [
              "coverageScope",
              "evidenceIds",
              "issueIds",
              "memory",
            ]),
      );
    if (action === "confirm_manifest" || action === "start_attempt") {
      kernelText(body.manifestIdentityHash, 64);
      return action === "confirm_manifest"
        ? k.confirmManifest(id, version, body.manifestIdentityHash, cap)
        : k.startAttempt(id, version, body.manifestIdentityHash, cap);
    }
    if (action === "prepare_attempt") return k.prepareAttempt(id, version, cap);
    if (action === "cancel_attempt") return k.cancelAttempt(id, version, cap);
    if (action === "cancel") return k.cancel(id, version, cap);
    if (action === "prepare_effect")
      return k.prepareEffect(id, version, body.payload, cap);
    kernelText(body.previewHash, 64);
    kernelText(body.authorityCommandId, 160);
    const receipt = k.commitEffect(
      id,
      version,
      body.previewHash,
      body.authorityCommandId,
      cap,
    );
    if(receipt.effectKind==="append_revision"){
      try{await k.recordOpinionRevisionAdoption(receipt,cap);}
      catch{/* The receipt is already canonical; the opinions workspace exposes and can repair this missing link. */}
    }
    if (
      ["patch_brief", "formal_direction_change"].includes(receipt.effectKind)
    ) {
      try {
        return { ...receipt, briefPublication: k.publishBrief(cap) };
      } catch {
        return {
          ...receipt,
          briefPublication: {
            status: "repair_required",
            canonicalResultSaved: true,
          },
        };
      }
    }
    return receipt;
  }
}
