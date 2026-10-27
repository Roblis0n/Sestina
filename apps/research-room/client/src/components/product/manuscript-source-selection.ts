import type { ManuscriptSelectedSourceKind, ManuscriptSourceChoiceDto, ManuscriptSourceKind, ManuscriptSourceSelectionDto, ManuscriptUpdateSourceKind } from "../../api/manuscript-dto.js";

function reportCandidateId(choice: ManuscriptSourceChoiceDto): string {
  if (choice.kind !== "reproduction" || !choice.candidateId || choice.id !== `reproduction:${choice.candidateId}`)
    throw Error("invalid_reproduction_choice");
  return choice.candidateId;
}

function choiceSelection(kind: ManuscriptSourceKind, choice: ManuscriptSourceChoiceDto): Record<string, unknown> {
  if (kind === "brief") return { kind, briefVersionId: choice.revisionId ?? choice.id };
  if (kind === "design") return { kind, candidateId: choice.candidateId, draftId: choice.draftId };
  if (kind === "literature" || kind === "results" || kind === "figure") return { kind, artifactId: choice.artifactId, revisionId: choice.revisionId };
  if (kind === "revision_evidence" || kind === "source") return { kind, artifactId: choice.artifactId, revisionId: choice.revisionId };
  return { kind, reportId: reportCandidateId(choice) };
}

export function selectionFromChoices(choices: Partial<Record<ManuscriptSelectedSourceKind, ManuscriptSourceChoiceDto>>, revisionEvidence: ManuscriptSourceChoiceDto[] = []): ManuscriptSourceSelectionDto {
  const selected: ManuscriptSourceSelectionDto = { briefVersionId: null, design: null, literature: null, results: null, reproductionReportId: null, revisionEvidence: [] };
  const brief = choices.brief;
  if (brief) selected.briefVersionId = brief.revisionId ?? brief.id;
  const design = choices.design;
  if (design?.candidateId && design.draftId) selected.design = { candidateId: design.candidateId, draftId: design.draftId };
  for (const kind of ["literature", "results"] as const) {
    const value = choices[kind];
    if (value?.artifactId && value.revisionId) selected[kind] = { artifactId: value.artifactId, revisionId: value.revisionId };
  }
  const reproduction = choices.reproduction;
  if (reproduction) selected.reproductionReportId = reportCandidateId(reproduction);
  selected.revisionEvidence = revisionEvidence.flatMap((choice) => choice.artifactId && choice.revisionId ? [{ artifactId: choice.artifactId, revisionId: choice.revisionId }] : []);
  return selected;
}

export function sourceSelectionChoices(choices: Partial<Record<ManuscriptUpdateSourceKind, ManuscriptSourceChoiceDto>>, revisionEvidence: ManuscriptSourceChoiceDto[] = []) {
  const selected = (Object.entries(choices) as [ManuscriptUpdateSourceKind, ManuscriptSourceChoiceDto | undefined][]).flatMap(([kind, value]) => value ? [choiceSelection(kind, value)] : []);
  return [...selected, ...revisionEvidence.map((choice) => choiceSelection("revision_evidence", choice))];
}
