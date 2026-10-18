import type { AgentBudgetDto, AgentScopeDto } from "./agent-dto.js";

export function renewedAgentScope(
  scope: AgentScopeDto,
  budget: AgentBudgetDto,
  validUntil: string,
  piTokens: number,
  piSeconds: number,
): AgentScopeDto {
  return {
    ...scope,
    budget,
    validUntil,
    ...(scope.managedPi
      ? {
          managedPi: {
            ...scope.managedPi,
            maxTokens: piTokens,
            maxDurationMs: piSeconds * 1000,
          },
        }
      : {}),
  };
}
