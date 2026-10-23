import { desktop } from "./desktop.js";
import type { DesktopReply } from "@sestina/application-ports";
import {
  decodeManuscriptExportPreparation,
  decodeManuscriptExportReleaseResult,
  decodeManuscriptExportSaveResult,
  type ManuscriptExportPreparationDto,
  type PrepareManuscriptExportRequestDto,
  type ReleaseManuscriptExportRequestDto,
  type SaveManuscriptExportRequestDto,
} from "./manuscript-export-dto.js";

function requireBridge() {
  const bridge = desktop();
  if (!bridge) throw Error("desktop_export_unavailable");
  return bridge;
}
function checkReply(reply: DesktopReply): unknown {
  if (!reply.ok) throw Error(reply.error?.code ?? "manuscript_export_failed");
  return reply.value;
}

export async function prepareManuscriptExport(
  input: PrepareManuscriptExportRequestDto,
): Promise<ManuscriptExportPreparationDto> {
  const reply = await requireBridge().methods.prepareManuscriptExport(input);
  return decodeManuscriptExportPreparation(checkReply(reply), input);
}

export async function saveManuscriptExport(
  input: SaveManuscriptExportRequestDto,
): Promise<ReturnType<typeof decodeManuscriptExportSaveResult>> {
  const reply = await requireBridge().methods.saveManuscriptExport(input);
  return decodeManuscriptExportSaveResult(checkReply(reply));
}

export async function releaseManuscriptExport(
  input: ReleaseManuscriptExportRequestDto,
): Promise<{ released: boolean }> {
  const reply = await requireBridge().methods.releaseManuscriptExport(input);
  return decodeManuscriptExportReleaseResult(checkReply(reply));
}
