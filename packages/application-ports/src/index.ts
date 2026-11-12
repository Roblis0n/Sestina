/** Transport contract. HTTP and the future preload adapter carry these values only. */
export * from "./desktop-port.js";
export type KernelWireValue =
  | null
  | boolean
  | number
  | string
  | readonly KernelWireValue[]
  | { readonly [key: string]: KernelWireValue };
export interface KernelSessionProjection {
  readonly projectId: string | null;
  readonly sessionGeneration: number;
  readonly automaticSend: boolean;
  readonly readOnly?: boolean;
}
export const KERNEL_COMMANDS = [
  "workflow_author_matrix_open", "workflow_author_matrix_read", "workflow_author_matrix_material", "workflow_author_matrix_save", "workflow_author_matrix_prepare", "workflow_author_matrix_export",
  "workflow_register_read", "workflow_register_sources", "workflow_register_preview", "workflow_register_mutate", "workflow_register_export",
  "workflow_metadata_choices", "workflow_metadata_selection_preview", "workflow_metadata_selection_import",
  "workflow_opinions_delivery_choices",
  "workflow_opinions_author_choices", "workflow_opinions_author_link_preview", "workflow_opinions_author_link_save", "workflow_opinions_author_claim_preview", "workflow_opinions_author_claim_save",
  "workflow_opinions_docx_preview", "workflow_opinions_docx_import",
  "manuscript_external_list", "manuscript_external_read", "manuscript_external_compare", "manuscript_external_save",
  "workflow_analysis_preview",
  "workflow_ols_common_preview", "workflow_ols_comparison_preview", "workflow_ols_comparison_local",
  "figures_sources", "figures_preview", "figures_save", "figures_read", "figures_list", "figures_prepare",
  "manuscripts", "manuscript_read", "manuscript_create", "manuscript_save", "manuscript_draft_input", "manuscript_save_candidate", "manuscript_prepare_adoption", "manuscript_record_adoption", "manuscript_check_updates", "manuscript_update", "manuscript_author_evidence_choices", "manuscript_author_evidence_preview", "manuscript_bibliography_choices", "manuscript_bibliography_preview", "manuscript_author_evidence_save", "manuscript_bibliography_save", "manuscript_handoff_preview", "manuscript_export_projection",
  "reproduction_list", "reproduction_read", "reproduction_save", "reproduction_prefill", "reproduction_sources", "reproduction_compare", "reproduction_report", "reproduction_save_report", "reproduction_prepare", "reproduction_export",
  "backup_project",
  "agent_memory_proposal",
  "branch_list", "branch_create", "branch_compare", "branch_adopt", "branch_abandon",
  "impact_preview", "impact_prepare",
  "workflow_text_revision", "workflow_text_revision_save", "workflow_text_revision_prepare",
  "workflow_literature_read", "workflow_literature_matrix", "workflow_literature_input", "workflow_literature_save", "workflow_literature_prepare", "workflow_literature_claims",
  "workflow_results_sources", "workflow_results_input", "workflow_results_local", "workflow_results_read", "workflow_results_save", "workflow_results_compare", "workflow_results_prepare",
  "workflow_opinions_list", "workflow_opinions_open", "workflow_opinions_read", "workflow_opinions_save", "workflow_opinions_preview", "workflow_opinions_adoptions", "workflow_opinions_link_adoption", "workflow_opinions_apply_reply_candidate", "workflow_opinions_prepare_matrix", "workflow_opinions_prepare_replies", "workflow_opinions_decompose_input", "workflow_opinions_reply_input", "workflow_opinions_revision", "workflow_opinions_revision_save", "workflow_opinions_revision_prepare", "workflow_opinions_revision_recover", "workflow_opinions_source_preview", "workflow_opinions_source_refresh", "workflow_opinions_target_reanchor", "workflow_opinions_review_response_basis",
  "workflow_research_design_list", "workflow_research_design_read", "workflow_research_design_create", "workflow_research_design_save", "workflow_research_design_draft_input", "workflow_research_design_save_candidate", "workflow_research_design_adoption_preview", "workflow_research_design_prepare_adoption", "workflow_research_design_record_adoption", "workflow_research_design_step_readiness", "workflow_research_design_prepare_step", "workflow_research_design_link_run",
  "workflow_read", "workflow_decision_preview", "workflow_decide", "workflow_review", "workflow_bibliography_import", "workflow_bibliography_export", "workflow_metadata_preview", "workflow_metadata_query",
  "agent_hosts", "agent_host_connect", "agent_host_disconnect", "agent_task_control",
  "agent_handoff_context", "agent_handoff_import",
  "agent_list", "agent_options", "agent_create", "agent_preview", "agent_approve", "agent_read", "agent_start", "agent_pause", "agent_cancel", "agent_revoke", "agent_direction", "agent_candidate", "agent_review", "agent_handoff", "agent_analysis_plans", "agent_analysis_preview", "agent_analysis_approve",
  "materials",
  "material_source",
  "intake_material",
  "preview_forget_material",
  "forget_material",
  "workspace",
  "rebuild_views",
  "legacy_detail",
  "legacy_history",
  "convert_legacy",
  "enable_host_bridge",
  "revoke_host_bridge",
  "import_envelope",
  "memory",
  "privacy_status",
  "privacy_copy_preview",
  "privacy_cleanup",
  "recall_memory",
  "govern_memory",
  "brief",
  "publish_brief",
  "memory_source",
  "relationships",
  "artifact_context",
  "coverage",
  "brief_conflict",
  "correction_history",
  "create",
  "read",
  "manifest",
  "list",
  "lookup",
  "edit",
  "prepare_manifest",
  "confirm_manifest",
  "skip_assessment",
  "prepare_attempt",
  "start_attempt",
  "cancel_attempt",
  "cancel",
  "prepare_effect",
  "commit",
  "prepare_compensation",
  "append_correction",
] as const;
export type KernelCommandName = (typeof KERNEL_COMMANDS)[number];
/** Read-only desktop commands are shared by the API and native bridge boundary. */
export const KERNEL_READ_ONLY_COMMANDS = [
  "workflow_author_matrix_open", "workflow_author_matrix_read", "workflow_author_matrix_material",
  "workflow_register_read", "workflow_register_sources", "workflow_register_preview",
  "workflow_metadata_choices", "workflow_metadata_selection_preview",
  "workflow_opinions_delivery_choices",
  "workflow_opinions_author_choices", "workflow_opinions_author_link_preview", "workflow_opinions_author_claim_preview",
  "workflow_opinions_docx_preview",
  "manuscript_external_list", "manuscript_external_read", "manuscript_external_compare",
  "workflow_analysis_preview",
  "workflow_ols_common_preview", "workflow_ols_comparison_preview",
  "figures_sources", "figures_preview", "figures_read", "figures_list",
  "manuscripts", "manuscript_read", "manuscript_draft_input", "manuscript_check_updates", "manuscript_author_evidence_choices", "manuscript_author_evidence_preview", "manuscript_bibliography_choices", "manuscript_bibliography_preview", "manuscript_handoff_preview", "manuscript_export_projection",
  "reproduction_list", "reproduction_read", "reproduction_prefill", "reproduction_sources", "reproduction_compare", "reproduction_report", "reproduction_export",
  "workspace", "materials", "workflow_read", "workflow_text_revision",
  "workflow_literature_read", "workflow_literature_matrix", "workflow_literature_input", "workflow_literature_claims",
  "workflow_results_sources", "workflow_results_input", "workflow_results_read",
  "workflow_opinions_list", "workflow_opinions_read", "workflow_opinions_preview", "workflow_opinions_adoptions", "workflow_opinions_source_preview",
  "workflow_opinions_decompose_input", "workflow_opinions_reply_input", "workflow_opinions_revision",
  "workflow_research_design_list", "workflow_research_design_read", "workflow_research_design_draft_input", "workflow_research_design_adoption_preview", "workflow_research_design_step_readiness", "workflow_research_design_prepare_step",
  "branch_list", "branch_compare", "impact_preview", "workflow_metadata_preview",
  "agent_list", "agent_read", "agent_candidate", "agent_options", "material_source",
  "preview_forget_material", "read", "brief", "relationships", "artifact_context", "coverage",
  "brief_conflict", "correction_history", "list", "lookup", "legacy_history", "legacy_detail",
  "memory", "privacy_status", "memory_source",
] as const satisfies readonly KernelCommandName[];
export type KernelCommandRequest = {
  readonly projectId: string;
  readonly sessionGeneration: number;
  readonly action: KernelCommandName;
} & Readonly<Record<string, KernelWireValue>>;
export interface KernelApplicationPort {
  status(): KernelSessionProjection;
  open(input: {
    readonly projectPath: string;
    readonly readOnly?: boolean;
  }): Promise<KernelSessionProjection & { readonly schema: number }>;
  close(): void;
  execute(
    input: KernelCommandRequest,
    requireSession?: boolean,
  ): Promise<unknown>;
}
export interface KernelTransport {
  invoke(request: KernelCommandRequest, signal?: AbortSignal): Promise<unknown>;
}
export function decodeKernelSession(value: unknown): KernelSessionProjection {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("invalid_payload");
  const v = value as Record<string, unknown>;
  if (
    (v.projectId !== null &&
      (typeof v.projectId !== "string" ||
        !/^rprj_[0-9A-HJKMNP-TV-Z]{26}$/.test(v.projectId))) ||
    !Number.isSafeInteger(v.sessionGeneration) ||
    Number(v.sessionGeneration) < 0 ||
    v.automaticSend !== false
  )
    throw new Error("invalid_payload");
  if (v.readOnly !== undefined && typeof v.readOnly !== "boolean")
    throw new Error("invalid_payload");
  return {
    readOnly: v.readOnly === true,
    projectId: v.projectId,
    sessionGeneration: v.sessionGeneration as number,
    automaticSend: false,
  };
}
