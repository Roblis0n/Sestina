/** Transport contract. HTTP and the future preload adapter carry these values only. */
export * from "./desktop-port.js";
export type * from "./analysis-table-join.js";
export type KernelWireValue =
  | null
  | boolean
  | number
  | string
  | readonly KernelWireValue[]
  | { readonly [key: string]: KernelWireValue };
export interface KernelSessionProjection {
  readonly projectId: string | null;
  readonly projectTitle?: string;
  readonly sessionGeneration: number;
  readonly automaticSend: boolean;
  readonly readOnly?: boolean;
}
/** Top-level transport fields and read-only policy for each Kernel command. */
export const KERNEL_COMMAND_DEFINITIONS = {
  workflow_author_matrix_open: { fields: ["input"], readOnly: true },
  workflow_author_matrix_read: { fields: ["input"], readOnly: true },
  workflow_author_matrix_material: { fields: ["input"], readOnly: true },
  workflow_author_matrix_save: { fields: ["input"], readOnly: false },
  workflow_author_matrix_prepare: { fields: ["input"], readOnly: false },
  workflow_author_matrix_export: { fields: ["input"], readOnly: false },
  workflow_register_read: { fields: ["input"], readOnly: true },
  workflow_register_sources: { fields: ["input"], readOnly: true },
  workflow_register_preview: { fields: ["input"], readOnly: true },
  workflow_register_mutate: { fields: ["input","confirmed"], readOnly: false },
  workflow_register_export: { fields: ["input"], readOnly: false },
  workflow_metadata_choices: { fields: ["input"], readOnly: true },
  workflow_metadata_selection_preview: { fields: ["input"], readOnly: true },
  workflow_metadata_selection_import: { fields: ["input"], readOnly: false },
  workflow_opinions_delivery_choices: { fields: ["input"], readOnly: true },
  workflow_opinions_author_choices: { fields: ["input"], readOnly: true },
  workflow_opinions_author_link_preview: { fields: ["input"], readOnly: true },
  workflow_opinions_author_link_save: { fields: ["input"], readOnly: false },
  workflow_opinions_author_claim_preview: { fields: ["input"], readOnly: true },
  workflow_opinions_author_claim_save: { fields: ["input"], readOnly: false },
  workflow_opinions_reply_context_preview: { fields: ["input"], readOnly: true },
  workflow_opinions_dismiss_reply_suggestion: { fields: ["input"], readOnly: false },
  workflow_opinions_docx_preview: { fields: ["input"], readOnly: true },
  workflow_opinions_docx_import: { fields: ["input"], readOnly: false },
  workflow_opinions_word_follow_up_preview: { fields: ["input"], readOnly: true },
  workflow_opinions_word_follow_up_import: { fields: ["input"], readOnly: false },
  workflow_opinions_word_follow_up_read: { fields: ["input"], readOnly: true },
  workflow_opinions_follow_up_replies: { fields: ["input"], readOnly: true },
  workflow_opinions_follow_up_save: { fields: ["input"], readOnly: false },
  manuscript_external_list: { fields: ["input"], readOnly: true },
  manuscript_external_read: { fields: ["input"], readOnly: true },
  manuscript_external_compare: { fields: ["input"], readOnly: true },
  manuscript_external_save: { fields: ["input"], readOnly: false },
  manuscript_edit_workspace: { fields: ["input"], readOnly: true },
  manuscript_edit_preview: { fields: ["input"], readOnly: true },
  manuscript_edit_compare: { fields: ["input"], readOnly: true },
  manuscript_edit_pending: { fields: ["input"], readOnly: true },
  manuscript_edit_save: { fields: ["input"], readOnly: false },
  manuscript_collation_workspace: { fields: ["input"], readOnly: true },
  manuscript_collation_save: { fields: ["input"], readOnly: false },
  manuscript_collation_opinion: { fields: ["input"], readOnly: false },
  analysis_units: { fields: ["input"], readOnly: true },
  run_subject_means: { fields: ["input"], readOnly: false },
  read_subject_means: { fields: ["input"], readOnly: true },
  workflow_analysis_preview: { fields: ["input"], readOnly: true },
  workflow_table_join_preview: { fields: ["input"], readOnly: true },
  workflow_table_join_save: { fields: ["input", "confirmed"], readOnly: false },
  workflow_table_join_read: { fields: ["input"], readOnly: true },
  workflow_table_join_reference_choices: { fields: ["input"], readOnly: true },
  workflow_table_join_reference_impact: { fields: ["input"], readOnly: true },
  workflow_table_join_reference_save: { fields: ["input", "confirmed"], readOnly: false },
  workflow_table_join_analysis_choices: { fields: ["input"], readOnly: true },
  workflow_observation_correction: { fields: ["input"], readOnly: false },
  workflow_table_join_analysis_reuse: { fields: ["input"], readOnly: true },
  workflow_table_join_result_choices: { fields: ["input"], readOnly: true },
  workflow_table_join_results_compare: { fields: ["input"], readOnly: true },
  workflow_table_join_results_observations: { fields: ["input"], readOnly: true },
  workflow_table_join_results_draft_choices: { fields: ["input"], readOnly: true },
  workflow_table_join_results_draft_preview: { fields: ["input"], readOnly: true },
  workflow_table_join_results_draft_save: { fields: ["input", "confirmed"], readOnly: false },
  workflow_table_join_author_review_preview: { fields: ["input"], readOnly: true },
  workflow_table_join_author_review_save: { fields: ["input", "confirmed"], readOnly: false },
  workflow_ols_common_preview: { fields: ["input"], readOnly: true },
  workflow_ols_comparison_preview: { fields: ["input"], readOnly: true },
  workflow_ols_comparison_local: { fields: ["input"], readOnly: false },
  figures_sources: { fields: ["input"], readOnly: true },
  figures_preview: { fields: ["input"], readOnly: true },
  figures_save: { fields: ["input"], readOnly: false },
  figures_read: { fields: ["input"], readOnly: true },
  figures_list: { fields: ["input"], readOnly: true },
  figures_prepare: { fields: ["input"], readOnly: false },
  manuscripts: { fields: [], readOnly: true },
  manuscript_read: { fields: ["input"], readOnly: true },
  manuscript_create: { fields: ["input"], readOnly: false },
  manuscript_save: { fields: ["input"], readOnly: false },
  manuscript_draft_input: { fields: ["input"], readOnly: true },
  manuscript_save_candidate: { fields: ["input"], readOnly: false },
  manuscript_prepare_adoption: { fields: ["input"], readOnly: false },
  manuscript_record_adoption: { fields: ["input"], readOnly: false },
  manuscript_check_updates: { fields: ["input"], readOnly: true },
  manuscript_update: { fields: ["input"], readOnly: false },
  manuscript_author_evidence_choices: { fields: ["input"], readOnly: true },
  manuscript_author_evidence_preview: { fields: ["input"], readOnly: true },
  manuscript_bibliography_choices: { fields: ["input"], readOnly: true },
  manuscript_bibliography_preview: { fields: ["input"], readOnly: true },
  manuscript_author_evidence_save: { fields: ["input"], readOnly: false },
  manuscript_author_statement_preview: { fields: ["input"], readOnly: true },
  manuscript_author_statement_save: { fields: ["input"], readOnly: false },
  manuscript_executed_method_preview: { fields: ["input"], readOnly: true },
  manuscript_mapping_basis_read: { fields: ["input"], readOnly: true },
  manuscript_executed_method_append: { fields: ["input"], readOnly: false },
  manuscript_bibliography_save: { fields: ["input"], readOnly: false },
  manuscript_handoff_preview: { fields: ["input"], readOnly: true },
  revision_delivery_workspace: { fields: ["input"], readOnly: true },
  revision_delivery_save_draft: { fields: ["input"], readOnly: false },
  manuscript_figure_observation_choices: { fields: ["input"], readOnly: true },
  manuscript_figure_observation_preview: { fields: ["input"], readOnly: true },
  manuscript_export_projection: { fields: ["input"], readOnly: true },
  reproduction_list: { fields: ["input"], readOnly: true },
  reproduction_read: { fields: ["input"], readOnly: true },
  reproduction_save: { fields: ["input"], readOnly: false },
  reproduction_prefill: { fields: ["input"], readOnly: true },
  reproduction_sources: { fields: ["input"], readOnly: true },
  reproduction_compare: { fields: ["input"], readOnly: true },
  reproduction_report: { fields: ["input"], readOnly: true },
  reproduction_save_report: { fields: ["input"], readOnly: false },
  reproduction_prepare: { fields: ["input"], readOnly: false },
  reproduction_export: { fields: ["input"], readOnly: true },
  backup_project: { fields: [], readOnly: false },
  agent_memory_proposal: { fields: ["input"], readOnly: false },
  branch_list: { fields: ["input"], readOnly: true },
  branch_create: { fields: ["input"], readOnly: false },
  branch_compare: { fields: ["input"], readOnly: true },
  branch_adopt: { fields: ["input"], readOnly: false },
  branch_abandon: { fields: ["input"], readOnly: false },
  impact_preview: { fields: ["input"], readOnly: true },
  impact_prepare: { fields: ["input"], readOnly: false },
  workflow_text_revision: { fields: ["input"], readOnly: true },
  workflow_text_revision_save: { fields: ["input"], readOnly: false },
  workflow_text_revision_prepare: { fields: ["input"], readOnly: false },
  workflow_literature_read: { fields: ["input"], readOnly: true },
  workflow_literature_matrix: { fields: ["input"], readOnly: true },
  workflow_literature_input: { fields: ["input"], readOnly: true },
  workflow_literature_save: { fields: ["input"], readOnly: false },
  workflow_literature_prepare: { fields: ["input"], readOnly: false },
  workflow_literature_claims: { fields: ["input"], readOnly: true },
  workflow_results_sources: { fields: ["input"], readOnly: true },
  workflow_results_input: { fields: ["input"], readOnly: true },
  workflow_results_local: { fields: ["input"], readOnly: false },
  workflow_results_read: { fields: ["input"], readOnly: true },
  workflow_results_save: { fields: ["input"], readOnly: false },
  workflow_results_compare: { fields: ["input"], readOnly: false },
  workflow_results_prepare: { fields: ["input"], readOnly: false },
  workflow_opinions_list: { fields: [], readOnly: true },
  workflow_opinions_manuscripts: { fields: [], readOnly: true },
  workflow_opinions_open: { fields: ["input"], readOnly: false },
  workflow_opinions_read: { fields: ["input"], readOnly: true },
  workflow_opinions_save: { fields: ["input"], readOnly: false },
  workflow_opinions_preview: { fields: ["input"], readOnly: true },
  workflow_opinions_adoptions: { fields: ["input"], readOnly: true },
  workflow_opinions_link_adoption: { fields: ["input"], readOnly: false },
  workflow_opinions_apply_reply_candidate: { fields: ["input"], readOnly: false },
  workflow_opinions_prepare_matrix: { fields: ["input"], readOnly: false },
  workflow_opinions_prepare_replies: { fields: ["input"], readOnly: false },
  workflow_opinions_decompose_input: { fields: ["input"], readOnly: true },
  workflow_opinions_reply_input: { fields: ["input"], readOnly: true },
  workflow_opinions_revision: { fields: ["input"], readOnly: true },
  workflow_opinions_revision_save: { fields: ["input"], readOnly: false },
  workflow_opinions_revision_prepare: { fields: ["input"], readOnly: false },
  workflow_opinions_revision_recover: { fields: ["input"], readOnly: false },
  workflow_opinions_source_preview: { fields: ["input"], readOnly: true },
  workflow_opinions_source_refresh: { fields: ["input"], readOnly: false },
  workflow_opinions_target_reanchor: { fields: ["input"], readOnly: false },
  workflow_opinions_review_response_basis: { fields: ["input"], readOnly: false },
  workflow_research_design_list: { fields: [], readOnly: true },
  workflow_research_design_read: { fields: ["input"], readOnly: true },
  workflow_research_design_create: { fields: ["input"], readOnly: false },
  workflow_research_design_save: { fields: ["input"], readOnly: false },
  workflow_research_design_draft_input: { fields: ["input"], readOnly: true },
  workflow_research_design_save_candidate: { fields: ["input"], readOnly: false },
  workflow_research_design_adoption_preview: { fields: ["input"], readOnly: true },
  workflow_research_design_prepare_adoption: { fields: ["input"], readOnly: false },
  workflow_research_design_record_adoption: { fields: ["input"], readOnly: false },
  workflow_research_design_step_readiness: { fields: ["input"], readOnly: true },
  workflow_research_design_prepare_step: { fields: ["input"], readOnly: true },
  workflow_research_design_link_run: { fields: ["input"], readOnly: false },
  workflow_read: { fields: ["input"], readOnly: true },
  workflow_decision_preview: { fields: ["input"], readOnly: false },
  workflow_decide: { fields: ["input","confirmed"], readOnly: false },
  workflow_review: { fields: ["input"], readOnly: false },
  workflow_bibliography_import: { fields: ["input"], readOnly: false },
  workflow_bibliography_export: { fields: ["input"], readOnly: false },
  workflow_metadata_preview: { fields: ["input"], readOnly: true },
  workflow_metadata_query: { fields: ["input","confirmed"], readOnly: false },
  agent_hosts: { fields: [], readOnly: false },
  agent_host_connect: { fields: ["input","confirmed"], readOnly: false },
  agent_host_disconnect: { fields: ["input"], readOnly: false },
  agent_task_control: { fields: ["input"], readOnly: false },
  agent_handoff_context: { fields: [], readOnly: false },
  agent_handoff_import: { fields: ["input"], readOnly: false },
  agent_list: { fields: [], readOnly: true },
  agent_options: { fields: [], readOnly: true },
  agent_create: { fields: ["input"], readOnly: false },
  agent_preview: { fields: ["input"], readOnly: false },
  agent_approve: { fields: ["input","confirmed"], readOnly: false },
  agent_read: { fields: ["input"], readOnly: true },
  agent_start: { fields: ["input"], readOnly: false },
  agent_pause: { fields: ["input"], readOnly: false },
  agent_cancel: { fields: ["input"], readOnly: false },
  agent_revoke: { fields: ["input"], readOnly: false },
  agent_direction: { fields: ["input","confirmed"], readOnly: false },
  agent_candidate: { fields: ["input"], readOnly: true },
  agent_review: { fields: ["input"], readOnly: false },
  agent_handoff: { fields: ["input","confirmed"], readOnly: false },
  agent_analysis_plans: { fields: ["input"], readOnly: false },
  agent_analysis_preview: { fields: ["input"], readOnly: false },
  agent_analysis_approve: { fields: ["input","confirmed"], readOnly: false },
  materials: { fields: [], readOnly: true },
  material_source: { fields: ["input"], readOnly: true },
  intake_material: { fields: ["input"], readOnly: false },
  preview_forget_material: { fields: ["objectRef"], readOnly: true },
  forget_material: { fields: ["commandId","expectedRevision","input"], readOnly: false },
  workspace: { fields: ["query"], readOnly: true },
  rebuild_views: { fields: [], readOnly: false },
  legacy_detail: { fields: ["sourceKind","sourceId"], readOnly: true },
  legacy_history: { fields: ["sourceKind","limit","cursor"], readOnly: true },
  convert_legacy: { fields: ["sourceKind","sourceId","suggestion"], readOnly: false },
  enable_host_bridge: { fields: [], readOnly: false },
  revoke_host_bridge: { fields: [], readOnly: false },
  import_envelope: { fields: ["envelope"], readOnly: false },
  memory: { fields: [], readOnly: true },
  privacy_status: { fields: [], readOnly: true },
  privacy_copy_preview: { fields: [], readOnly: false },
  privacy_cleanup: { fields: ["planHash","resume","confirmed","copyAction"], readOnly: false },
  recall_memory: { fields: ["trigger","objectIds"], readOnly: false },
  govern_memory: { fields: ["commandId","expectedRevision","input"], readOnly: false },
  brief: { fields: [], readOnly: true },
  publish_brief: { fields: [], readOnly: false },
  memory_source: { fields: ["objectRef"], readOnly: true },
  relationships: { fields: ["query"], readOnly: true },
  artifact_context: { fields: ["objectRef"], readOnly: true },
  coverage: { fields: ["reviewId","effectKind","targetKinds"], readOnly: true },
  brief_conflict: { fields: ["reviewId"], readOnly: true },
  correction_history: { fields: ["reviewId"], readOnly: true },
  create: { fields: ["suggestion","sourceReviewId"], readOnly: false },
  read: { fields: ["reviewId"], readOnly: true },
  manifest: { fields: ["reviewId"], readOnly: false },
  list: { fields: ["limit","cursor"], readOnly: true },
  lookup: { fields: ["authorityCommandId"], readOnly: true },
  edit: { fields: ["reviewId","expectedVersion","suggestion"], readOnly: false },
  prepare_manifest: { fields: ["reviewId","expectedVersion","selection","useProvider"], readOnly: false },
  confirm_manifest: { fields: ["reviewId","expectedVersion","manifestIdentityHash","confirmed"], readOnly: false },
  skip_assessment: { fields: ["reviewId","expectedVersion","selection"], readOnly: false },
  prepare_attempt: { fields: ["reviewId","expectedVersion"], readOnly: false },
  start_attempt: { fields: ["reviewId","expectedVersion","manifestIdentityHash","confirmed"], readOnly: false },
  cancel_attempt: { fields: ["reviewId","expectedVersion"], readOnly: false },
  cancel: { fields: ["reviewId","expectedVersion"], readOnly: false },
  prepare_effect: { fields: ["reviewId","expectedVersion","payload"], readOnly: false },
  commit: { fields: ["reviewId","expectedVersion","previewHash","authorityCommandId","confirmed"], readOnly: false },
  prepare_compensation: { fields: ["receiptId","payload"], readOnly: false },
  append_correction: { fields: ["requestedCorrection","findingIndex","reviewId","expectedVersion","attemptId","originalAssessmentHash","reason"], readOnly: false },
} as const;

export type KernelCommandName = keyof typeof KERNEL_COMMAND_DEFINITIONS;
export const KERNEL_COMMANDS: readonly KernelCommandName[] = Object.keys(KERNEL_COMMAND_DEFINITIONS) as KernelCommandName[];
/** Read-only desktop commands are shared by the API and native bridge boundary. */
export const KERNEL_READ_ONLY_COMMANDS: readonly KernelCommandName[] = KERNEL_COMMANDS.filter(
  (name) => KERNEL_COMMAND_DEFINITIONS[name].readOnly,
);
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
  if (v.projectTitle !== undefined &&
      (typeof v.projectTitle !== "string" || !v.projectTitle.trim() || v.projectTitle.length > 1_048_576))
    throw new Error("invalid_payload");
  return {
    readOnly: v.readOnly === true,
    projectId: v.projectId,
    ...(typeof v.projectTitle === "string" ? { projectTitle: v.projectTitle } : {}),
    sessionGeneration: v.sessionGeneration as number,
    automaticSend: false,
  };
}
