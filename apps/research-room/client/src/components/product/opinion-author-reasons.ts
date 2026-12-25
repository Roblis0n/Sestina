/** Human-readable status reasons for author evidence and response bindings. */
export function opinionAuthorReasonLabel(reason: string, en: boolean): string {
  const labels: Record<string, readonly [string, string]> = {
    project_revision_changed: ["项目修订已变化，请核对当前草稿并重新准备送审", "The project revision changed. Check the current draft and prepare a new Review."],
    review_stale: ["原审议已过期，请重新准备送审", "This Review is out of date. Prepare a new Review."],
    opinion_response_scope: ["回复涉及的事项或已选回复发生冲突，请核对送审范围", "The issues and selected responses overlap. Check the submission scope."],
    matrix_not_adopted: ["所选矩阵已无法用于这些事项，请重新选择", "Choose an adopted matrix that applies to these issues."],
    revision_baseline_changed: ["原稿件或回复依据已变化，请重新核对", "The manuscript or reply evidence changed. Check the original sources."],
    bound_source_forgotten: ["绑定来源已遗忘", "The bound source was forgotten"],
    receipt_mismatch: ["采纳回执与原版本不符", "The adoption receipt does not match the original revision"],
    source_changed: ["绑定来源已变化", "The bound source has changed"],
    material_blob_missing: ["原材料文件缺失", "The original material file is missing"],
    material_blob_changed: ["原材料内容与记录不符", "Material contents do not match the saved record"],
    receipt_missing: ["找不到该正式修订的采纳回执", "The adoption receipt for this revision is missing"],
    material_unavailable: ["原材料不可访问或已遗忘", "The original material is inaccessible or forgotten"],
    source_missing: ["无法读取原来源版本", "The original source revision is unavailable"],
    opinion_binding_changed: ["原句、正式答复或依据的绑定不一致", "The sentence, adopted reply or evidence binding does not match"],
    result_unproven: ["冻结统计输出无法核验", "The frozen statistics output could not be verified"],
    corrupt_state: ["来源记录损坏，无法核验", "The source record is damaged and cannot be verified"],
    author_source_unavailable: ["来源不可访问", "Source unavailable"],
    author_source_corrupt: ["来源记录损坏，无法核验", "Source record is damaged and cannot be verified"],
    author_source_newer_available: ["来源有新版本", "A newer source version exists"],
    author_relation_changed: ["稿件中的对应关系已变化", "The relation in the manuscript has changed"],
    author_matrix_relationship_requires_review: ["矩阵行或摘录关系需复核", "Matrix row or excerpt relation needs review"],
    author_reply_binding_changed: ["回复文字、所选意见或依据已变化", "Response text, selected issues, or basis changed"],
    author_explicitly_retained_historical_basis: ["作者明确保留历史依据", "Author explicitly retained historical basis"],
    author_disposition_or_selected_basis_changed: ["作者处置或所选依据已变化", "Author disposition or selected basis changed"],
  };
  const label = labels[reason];
  if (label) return en ? label[1] : label[0];
  return reason.startsWith("author_") ? (en ? "The author basis needs review" : "作者依据需要复核") : reason;
}
