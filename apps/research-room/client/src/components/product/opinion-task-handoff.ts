import type { LiteratureInputDto } from "../../api/literature-dto.js";
import type { AgentRunDto } from "../../api/agent-dto.js";

interface OpinionTaskOrigin {
  itemId: string;
  roundCandidateId: string;
}

export type OpinionResearchTaskPrefill = OpinionTaskOrigin & (
  | { kind: "claim_check"; input: LiteratureInputDto }
  | { kind: "analysis"; material: { artifactId: string; revisionId: string; format: "json" | "csv" }; goal: string }
);

export type OpinionLiteratureTaskPrefill = OpinionTaskOrigin & {
  kind: "literature";
  question: string;
  evidence: { artifactId: string; revisionId: string }[];
};

export type OpinionResultsTaskPrefill = OpinionTaskOrigin & {
  kind: "results";
  source: { runId: string; candidateId: string };
};

export type OpinionTaskPrefill = OpinionResearchTaskPrefill | OpinionLiteratureTaskPrefill | OpinionResultsTaskPrefill;

export type OpinionCreatedTask = OpinionTaskOrigin & { run: AgentRunDto };
