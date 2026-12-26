const codes = new Set([
  "literature_dependency_stale", "literature_preview_changed", "literature_binding_changed", "literature_selection_empty",
  "source_selection_required", "matrix_not_adopted", "revision_baseline_changed", "quote_mismatch", "citation_outside_matrix_selection",
  "receipt_missing", "receipt_mismatch", "opinion_binding_changed", "opinion_author_basis_local_only",
  "destination_exists", "revision_archive_missing", "revision_archive_changed", "revision_archive_invalid",
  "revision_index_invalid", "revision_word_missing", "revision_history_unconfirmed", "revision_archive_expired",
  "revision_delivery_documents_required",
  "word_reply_author_required", "word_reply_delivery_unavailable",
  "revision_delivery_matrix_mismatch", "revision_delivery_manuscript_mismatch", "revision_delivery_report_mismatch", "revision_delivery_change_mismatch",
  "reproduction_conflict_resolution_required", "reproduction_relation_confirmation_required",
  "host_authentication_rejected", "host_response_rejected",
  "host_outbound_preview_required", "host_outbound_preview_changed", "host_authentication_required", "host_request_mismatch", "host_egress_rejected",
  "host_execution_boundary_unverified", "host_not_connected", "host_resume_requires_reconciliation", "host_cleanup_unconfirmed", "host_cleanup_failed", "host_execution_failed", "analysis_dependency_missing", "analysis_isolation_unavailable", "analysis_resource_limit", "context_limit_requires_selection",
  "task_ineligible", "task_yielded", "worker_failed", "participant_limit_exceeded", "derivation_limit_exceeded", "dependency_cycle_or_missing", "message_scope_denied", "recipient_missing", "host_version_unsupported", "host_capability_missing", "host_probe_timeout", "host_probe_failed", "host_disconnected", "host_command_rejected", "waiting_execution_boundary", "cancel_unconfirmed",
  "invalid_record",
  "corrupt_state",
  "future_schema",
  "stale_revision",
  "stale_object",
  "idempotency_conflict",
  "authority_required",
  "legacy_readonly",
  "illegal_transition",
  "relation_mismatch",
  "storage_unavailable",
  "commit_uncertain",
  "already_resolved",
  "invalid_provider_config",
  "provider_config_corrupt",
  "provider_key_required",
  "secure_storage_unavailable",
  "configuration_changed",
  "credential_binding_mismatch",
  "provider_configuration_busy",
  "confirmation_declined",
  "confirmation_expired",
  "confirmation_stale",
  "confirmation_in_progress",
  "session_changed",
  "invalid_payload",
  "invalid_sender",
  "request_too_large",
  "directory_selection_required",
  "native_credential_entry_required",
  "native_credential_entry_unavailable",
  "operation_failed",
  "export_in_progress",
  "export_cancelled",
  "export_preview_expired",
  "export_resource_limit",
  "pdf_resource_missing",
  "pdf_font_unavailable",
  "pdf_image_decode_failed",
  "pdf_resource_timeout",
  "pdf_print_timeout",
  "pdf_invalid_output",
  "pdf_layout_overflow",
  "pdf_resource_failed",
  "print_failed",
  "export_content_changed",
  "destination_changed",
  "export_recovery_retained",
  "export_backup_retained",
  "export_target_replaced",
  "export_access_failed",
  "export_storage_full",
  "export_location_missing",
  "source_missing",
  "source_changed",
  "source_parse_incomplete",
  "table_join_csv_required",
  "table_join_duplicate_reference_key",
  "table_join_not_derived",
  "table_join_output_limit",
  "table_join_record_unavailable",
  "table_join_reference_not_newer",
  "observation_key_missing",
  "reference_key_missing",
  "reference_column_missing",
  "output_column_collision",
  "invalid_output_column",
  "file_too_large",
  "unsupported_format",
  "external_manuscript_encoding_invalid", "external_manuscript_limit", "external_manuscript_invalid",
  "manuscript_binding_changed", "manuscript_scope_violation", "review_preview_changed", "result_unproven",
  "permission_denied",
  "project_busy",
  "grant_expired", "grant_revoked", "direction_stale", "budget_exhausted", "usage_unknown", "operation_unknown", "outbound_permission_denied", "output_limit_exceeded", "provider_unavailable", "adapter_protocol_error", "stalled", "unsupported_schema", "source_missing", "transport_required", "output_incomplete",
]);
const reasonsAllowed = new Set([
  "material_too_large",
  "material_output_limit",
  "material_page_limit",
  "material_archive_limit",
  "material_encoding_unsupported",
  "material_format_unsupported",
  "material_parser_failed",
  "material_parse_timeout",
  "material_invalid_format",
  "material_path_invalid",
  "material_blob_missing",
  "material_blob_changed",
  "material_unavailable",
  "material_locator_invalid",
  "material_parser_changed",
  "provider_not_sent",
  "project_session_changed",
  "project_read_only",
  "configuration_changed",
  "credential_binding_mismatch",
  "second_opinion_not_configured",
  "second_opinion_same_runtime",
  "provider_unavailable",
  "provider_generation_changed",
  "context_projection_changed",
  "project_state_changed",
  "review_version_changed",
  "manifest_changed",
  "source_missing",
  "source_changed",
  "source_parse_incomplete",
  "memory_changed",
  "privacy_changed",
  "provider_timeout",
  "provider_aborted",
  "provider_http_error",
  "provider_invalid_response",
  "provider_result_uncertain",
]);
/** IPC never transports native exception messages, stacks, paths or arbitrary
 * reason strings. A diagnostic ID identifies this observation, not a receipt. */
export function safeApplicationError(error: unknown) {
  const value =
    error && typeof error === "object"
      ? (error as Record<string, unknown>)
      : {};
  const candidate =
    typeof value.code === "string"
      ? value.code
      : error instanceof Error
        ? error.message
        : "";
  const code = codes.has(candidate) ? candidate : "operation_failed";
  const reasons = Array.isArray(value.reasons)
    ? value.reasons.filter(
        (x): x is string => typeof x === "string" && reasonsAllowed.has(x),
      )
    : [];
  const recoveryAction = reasons.includes("second_opinion_not_configured")
    ? "configure_second_opinion"
    : reasons.includes("second_opinion_same_runtime")
      ? "choose_distinct_provider"
      : code === "commit_uncertain"
        ? "lookup_saved_result"
        : ["provider_key_required", "credential_binding_mismatch"].includes(
              code,
            )
          ? "enter_bound_credential"
          : code === "provider_configuration_busy"
            ? "close_other_settings_or_recover_lock"
            : [
                  "configuration_changed",
                  "confirmation_stale",
                  "stale_revision",
                  "stale_object",
                ].includes(code)
              ? "prepare_current_preview"
              : "inspect_and_retry";
  return {
    code,
    reasons,
    retryability: code === "commit_uncertain" ? "unknown" : "user_decision",
    runState: code === "commit_uncertain" ? "unknown" : "stopped",
    recoveryAction,
  };
}
