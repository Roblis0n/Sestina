import type { MaterialListDto } from "../../api/material-dto.js";

export interface ActiveStructuredManuscriptHead {
  manuscriptId: string;
  draftId: string;
  artifactId: string;
  revisionId: string;
}

export interface StructuredManuscriptReadIdentity {
  manuscript: { manuscriptId: string; draftId: string };
  adoption: { artifactId: string; revisionId: string; receiptId: string } | null;
}

/** Resolve formal manuscript heads from active artifact revisions, not latest saved drafts. */
export function activeStructuredManuscriptHeads(catalog: MaterialListDto) {
  const heads = new Map<string, ActiveStructuredManuscriptHead | null>();
  for (const artifact of catalog.artifacts) {
    if (artifact.tombstone || !artifact.activeRevisionId) continue;
    const revision = artifact.revisions.find((entry) => entry.id === artifact.activeRevisionId);
    const marker = revision?.managedMaterial?.manuscript;
    if (!marker) continue;
    if (heads.has(marker.manuscriptId)) {
      heads.set(marker.manuscriptId, null);
      continue;
    }
    heads.set(marker.manuscriptId, {
      manuscriptId: marker.manuscriptId,
      draftId: marker.draftId,
      artifactId: artifact.id,
      revisionId: revision.id,
    });
  }
  return heads;
}

export function matchesFormalManuscriptRead(
  read: StructuredManuscriptReadIdentity,
  head: ActiveStructuredManuscriptHead | null | undefined,
) {
  const adoption = read.adoption;
  if (!head || !adoption?.receiptId) return false;
  return read.manuscript.manuscriptId === head.manuscriptId &&
    read.manuscript.draftId === head.draftId &&
    adoption.artifactId === head.artifactId &&
    adoption.revisionId === head.revisionId;
}
