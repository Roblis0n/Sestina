import type { CorrectionReplyWorkspaceDto } from "../../api/correction-publication-dto.js";

interface Pair {
  complete: boolean;
  sides: { sourceRef: object | null; runStatus: string | null }[];
}
interface Publication {
  results: { adopted: object | null };
  figure: { adopted: object | null };
  manuscript: object | null;
}
interface ResponseProgress {
  stage: CorrectionReplyWorkspaceDto["stage"];
  version: number;
  items: object[];
  deliveryDraft: object | null;
  deliveryHistoryId: string | null;
}

// Each label reflects its own receipt or verified output. A newer input alone
// says nothing about the status of a manuscript or its previous deliveries.
export function correctionProgress(en: boolean, plan?: Pair, publication?: Publication, response?: ResponseProgress) {
  const say = (zh: string, english: string) => en ? english : zh;
  let analysis = say("待核对来源", "Check sources");
  if (plan) {
    const confirmed = plan.sides.filter(side => side.sourceRef).length;
    const unknown = plan.sides.some(side => !side.sourceRef && ["unknown", "uncertain", "completed"].includes(side.runStatus ?? ""));
    analysis = plan.complete ? say("2/2 已复算", "2/2 complete") : String(confirmed) + "/2 · " +
      (unknown ? say("待核实", "Verify outcome") : say("尚未完成", "Incomplete"));
  }
  let paper = say("待核对稿件", "Check manuscript");
  if (publication?.manuscript) paper = (response ? "v" + String(response.version) + " · " : "") + say("稿件已采纳", "Manuscript adopted");
  else if (publication) {
    const count = Number(Boolean(publication.results.adopted)) + Number(Boolean(publication.figure.adopted));
    paper = count === 2 ? say("图表已采纳，待核对正文", "Check manuscript wording") :
      String(count) + say("/2 图表已采纳", "/2 objects adopted");
  }
  let reply = say("待核对历史交付", "Check prior delivery");
  if (response) {
    const count = String(response.items.length) + say(" 项 · ", " items · ");
    if (response.deliveryHistoryId) reply = count + say("已登记交付", "Recorded delivery");
    else if (response.deliveryDraft) reply = count + say("已保存交付草稿", "Delivery draft");
    else if (response.stage === "done") reply = count + say("答复已采纳", "Replies adopted");
    else if (response.stage === "replies") reply = count + say("待审议答复", "Review replies");
    else reply = count + say("待核对意见", "Review comments");
  }
  return { analysis, paper, reply };
}
