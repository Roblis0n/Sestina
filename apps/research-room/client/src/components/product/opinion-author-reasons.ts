/** Human-readable status reasons for author evidence and response bindings. */
export function opinionAuthorReasonLabel(reason: string, en: boolean): string {
  const labels: Record<string, readonly [string, string]> = {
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
