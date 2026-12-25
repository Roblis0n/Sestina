interface MatrixIdentity { artifactId: string; revisionId: string; receiptId: string }
interface ResponseIdentity { id: string; itemIds: readonly string[]; selected: boolean }
interface Submission { responseId: string; itemIds: readonly string[]; selectedResponseIds: readonly string[]; conflictingResponseIds: readonly string[]; staleReasons: readonly string[]; applicableMatrices: readonly MatrixIdentity[] }
interface Pending { reviewId: string; responseIds: readonly string[]; itemIds: readonly string[]; matchesCurrentDraft: boolean; canContinue: boolean; conflictReasons?: readonly string[] }

export function preparationMatrixKey(matrix: MatrixIdentity) {
  return JSON.stringify([matrix.artifactId, matrix.revisionId, matrix.receiptId]);
}

export function selectPreparationMatrix<T extends MatrixIdentity>(matrices: readonly T[], choice: string): T | undefined {
  if (!choice && matrices.length === 1) return matrices[0];
  return matrices.find(matrix => preparationMatrixKey(matrix) === choice);
}

const sameIds = (left: readonly string[], right: readonly string[]) => left.length === right.length &&
  new Set(left).size === left.length && new Set(right).size === right.length && left.every(id => right.includes(id));

export function replyPreparationState({ itemId, response, submission, pending, alreadyAdopted = false, unverifiedConflict = false }: {
  itemId: string;
  response: ResponseIdentity;
  submission?: Submission;
  pending: readonly Pending[];
  alreadyAdopted?: boolean;
  unverifiedConflict?: boolean;
}) {
  const itemIds = [...response.itemIds];
  if (submission?.responseId !== response.id || !itemIds.includes(itemId) || !sameIds(itemIds, submission.itemIds))
    return { kind: "unavailable" as const, itemIds };
  const matching = pending.filter(review => review.matchesCurrentDraft && review.responseIds.length === 1 &&
    review.responseIds[0] === response.id && sameIds(review.itemIds, itemIds));
  const continuable = matching.filter(review => review.canContinue);
  if (continuable.length === 1 && continuable[0])
    return { kind: "pending" as const, itemIds, matchingReviewId: continuable[0].reviewId };
  if (alreadyAdopted) return { kind: "already_adopted" as const, itemIds };
  if (unverifiedConflict || continuable.length > 1 || matching.some(review => !review.canContinue &&
    (!review.conflictReasons?.length || review.conflictReasons.some(reason => reason !== "project_revision_changed"))))
    return { kind: "review_conflict" as const, itemIds };
  if (!response.selected) return { kind: "not_selected" as const, itemIds };
  const conflictingResponseIds = [...new Set([...submission.conflictingResponseIds, ...submission.selectedResponseIds.filter(id => id !== response.id)])];
  if (conflictingResponseIds.length) return { kind: "scope_conflict" as const, itemIds, conflictingResponseIds };
  if (submission.staleReasons.length) return { kind: "basis_review" as const, itemIds };
  if (!submission.applicableMatrices.length) return { kind: "matrix_missing" as const, itemIds };
  return { kind: "ready" as const, itemIds };
}
