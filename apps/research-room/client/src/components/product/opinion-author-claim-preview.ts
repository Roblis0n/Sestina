import type { OpinionAuthorClaimPreviewDto } from "../../api/opinions-dto.js";

type ClaimIntent = Pick<OpinionAuthorClaimPreviewDto, "responseId" | "start" | "end" | "text" | "reason"> & {
  associationIds: string[];
  historical?: boolean;
};

export function assertOpinionClaimPreviewMatches(preview: OpinionAuthorClaimPreviewDto, intent: ClaimIntent): void {
  const ids = new Set(intent.associationIds);
  if (preview.responseId !== intent.responseId || preview.start !== intent.start || preview.end !== intent.end ||
      preview.text !== intent.text || preview.reason !== intent.reason || ids.size !== intent.associationIds.length ||
      preview.associations.length !== ids.size || preview.sourceStatus.length !== ids.size ||
      new Set(preview.associations.map(association => association.id)).size !== ids.size ||
      new Set(preview.sourceStatus.map(status => status.associationId)).size !== ids.size ||
      preview.associations.some(association => !ids.has(association.id)) ||
      preview.sourceStatus.some(status => !ids.has(status.associationId) || status.status === "unavailable" ||
        (!intent.historical && status.status !== "current"))) throw Error("invalid_opinions_projection");
}
