import { researchRoomApi } from "../../api/client.js";
import { decodeReview } from "../../api/kernel-dto.js";

export async function prepareAnalysisTableJoinReview(projectId: string, candidateId: string, en: boolean) {
  const draft = await researchRoomApi.kernel(projectId, "create", {
    suggestion: en ? "Register the derived CSV as research material" : "将按键补列生成的表登记为研究材料",
  }, decodeReview);
  const ready = await researchRoomApi.kernel(projectId, "skip_assessment", {
    reviewId: draft.id, expectedVersion: draft.version,
  }, decodeReview);
  return researchRoomApi.kernel(projectId, "prepare_effect", {
    reviewId: ready.id, expectedVersion: ready.version,
    payload: {
      kind: "register_material", candidateId,
      reason: en ? "Adopt this derived table" : "采纳这份按键补列派生表",
    },
  }, decodeReview);
}
