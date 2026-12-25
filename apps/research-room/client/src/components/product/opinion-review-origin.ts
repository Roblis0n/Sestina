import type { KernelReviewDto } from "../../api/kernel-dto.js";
import type { OpinionWorkspaceDto } from "../../api/opinions-dto.js";
import type { FollowUpTarget } from "./ProjectOpinionFollowUps.js";

export interface OpinionReviewOrigin {
  roundCandidateId: string;
  itemId: string;
  responseId: string;
  draftId: string;
  reviewId: string;
  candidateId: string;
  matrixRevisionId: string;
  revisionId?: string;
}

export interface OpinionReviewRoute {
  projectId: string;
  target: FollowUpTarget;
  origin: OpinionReviewOrigin;
}

export function opinionReviewCandidate(review: Pick<KernelReviewDto, "effectDraft">) {
  const payload = review.effectDraft?.payload;
  if (payload && typeof payload === "object" && !Array.isArray(payload) &&
    payload.kind === "register_material" && typeof payload.candidateId === "string") return payload.candidateId;
  return undefined;
}

export function submittedReply(route: OpinionReviewRoute, workspace: OpinionWorkspaceDto, review: KernelReviewDto) {
  const { projectId, target, origin } = route;
  if (workspace.round.projectId !== projectId || workspace.roundCandidateId !== origin.roundCandidateId ||
      target.roundCandidateId !== origin.roundCandidateId || target.itemId !== origin.itemId ||
      review.id !== origin.reviewId || opinionReviewCandidate(review) !== origin.candidateId) return;
  return workspace.pendingReplyReviews?.find(row =>
    row.reviewId === review.id && row.candidateId === origin.candidateId && row.draftId === origin.draftId &&
    row.matrix.revisionId === origin.matrixRevisionId && row.itemIds.includes(origin.itemId) &&
    row.frozenResponses.some(reply => reply.id === origin.responseId && reply.itemIds.includes(origin.itemId)));
}
