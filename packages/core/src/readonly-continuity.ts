interface ContinuityEpisode {
  readonly id: string;
  readonly status: string;
  readonly updatedAt: string;
  readonly artifactId: string;
  readonly lockedStart: { readonly baselineRevisionId: string };
  readonly candidateRevisionId?: string;
}

interface ContinuityDecision {
  readonly id: string;
  readonly status: string;
  readonly statement: string;
  readonly reopenConditions: readonly string[];
}

interface ContinuityIssue {
  readonly id: string;
  readonly status: string;
  readonly summary: string;
  readonly transitions: readonly { readonly reason: string }[];
  readonly resolution?: unknown;
}

/** Keep historical projections stable while sharing the selection rules. */
export function projectReadonlyContinuity(
  episodes: readonly ContinuityEpisode[],
  decisions: readonly ContinuityDecision[],
  issues: readonly ContinuityIssue[],
  format: "legacy" | "kernel",
) {
  const current = (status: string) =>
    ["active", "candidate_submitted", "reviewed", "user_action_required"].includes(status) ? 1 : 0;
  const episode = [...episodes].sort((left, right) =>
    current(right.status) - current(left.status) ||
    right.updatedAt.localeCompare(left.updatedAt) ||
    right.id.localeCompare(left.id),
  )[0];
  const marker = "Invalidation condition:";
  return {
    currentEpisode: episode ? {
      id: episode.id,
      status: episode.status,
      artifactId: episode.artifactId,
      baselineRevisionId: episode.lockedStart.baselineRevisionId,
      candidateRevisionId: episode.candidateRevisionId ?? null,
    } : null,
    activeDecisions: decisions
      .filter((item): item is ContinuityDecision & { readonly status: "accepted" | "frozen" } =>
        item.status === "accepted" || item.status === "frozen",
      )
      .map((item) => ({
        id: item.id,
        status: item.status,
        statement: item.statement,
        reopenCondition: format === "legacy"
          ? item.reopenConditions.length === 0 ? null : item.reopenConditions.join("; ")
          : item.reopenConditions.join("; ") || null,
      })),
    relevantIssues: issues.map((item) => {
      const reason = [...item.transitions].reverse().find((row) => row.reason.includes(marker))?.reason;
      const reopenCondition = reason === undefined
        ? null
        : format === "legacy"
          ? reason.slice(reason.indexOf(marker) + marker.length).trim() || null
          : reason.split(marker)[1]?.trim() ?? null;
      return {
        id: item.id,
        status: item.status,
        summary: item.summary,
        reopenCondition,
        resolutionRecorded: item.resolution !== undefined || item.status === "waived",
      };
    }),
  };
}
