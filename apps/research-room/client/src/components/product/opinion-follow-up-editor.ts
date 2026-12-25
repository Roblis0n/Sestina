import type { OpinionFollowUpReplyDto, OpinionResponseDto, OpinionWorkspaceDto } from "../../api/opinions-dto.js";
import { opinionTargetSelectionFromOffsets } from "./opinion-target-selection.js";

export interface FollowUpReplyTarget {
  projectId: string;
  roundCandidateId: string;
  draftId: string;
  itemId: string;
  responseId: string;
  adoptedKey?: string;
  suggestedAssociationId?: string;
}

export interface AutoPrepareReply {
  itemId: string;
  responseId: string;
  draftId: string;
  request: number;
}

export function blankOpinionResponse(itemId: string): OpinionResponseDto {
  return { id: `opn_response_${crypto.randomUUID().replaceAll("-", "")}`, itemIds: [itemId], selected: false,
    text: "", status: "draft", staleReasons: [], claimBindings: [], unverifiedClaims: [] };
}

export function resolveDraftResponse(responses: OpinionResponseDto[], itemId: string, responseId?: string) {
  const matches = responses.filter(row => row.itemIds.includes(itemId) &&
    (responseId === undefined || responseId === row.id));
  return matches.length === 1 ? matches[0] : undefined;
}

export function draftAdoption(replies: Pick<OpinionFollowUpReplyDto, "responseId" | "draftCandidateId">[], draftId: string | null, responseId: string) {
  const corresponding = replies.filter(row => row.responseId === responseId);
  if (draftId && corresponding.some(row => row.draftCandidateId === draftId)) return "adopted";
  if (!draftId || corresponding.some(row => !row.draftCandidateId)) return "unknown";
  return "not_found";
}

export function followUpReplyContext(workspace: OpinionWorkspaceDto, target: FollowUpReplyTarget) {
  if (workspace.round.projectId !== target.projectId || workspace.roundCandidateId !== target.roundCandidateId ||
      workspace.draftId !== target.draftId) return;
  const item = workspace.round.items.find(row => row.id === target.itemId);
  const response = resolveDraftResponse(workspace.round.responses, target.itemId, target.responseId);
  return item && response ? { item, response } : undefined;
}

export function replyTextSelection(text: string, field: Pick<HTMLTextAreaElement, "value" | "selectionStart" | "selectionEnd">) {
  if (text !== field.value) return;
  const selected = opinionTargetSelectionFromOffsets(text, String(field.selectionStart), String(field.selectionEnd));
  return selected ? { start: selected.start, end: selected.end, text: selected.quote } : undefined;
}
