/** Browser-safe projections for the local, immutable two-CSV join. */
export interface AnalysisTableJoinVersion {
  readonly artifactId: string;
  readonly revisionId: string;
}

export interface AnalysisTableJoinRule {
  readonly observationKey: string;
  readonly referenceKey: string;
  readonly columns: readonly { readonly referenceColumn: string; readonly outputColumn: string }[];
}

export interface AnalysisTableJoinRecordSelection {
  readonly table: "observation" | "reference";
  readonly record: number;
}

export interface AnalysisTableJoinPage {
  readonly offset?: number;
  readonly limit?: number;
  readonly conflictOffset?: number;
  readonly unusedOffset?: number;
  readonly sourceRecord?: AnalysisTableJoinRecordSelection;
}

export interface AnalysisTableJoinRecipe {
  readonly observation: AnalysisTableJoinVersion;
  readonly reference: AnalysisTableJoinVersion;
  readonly rule: AnalysisTableJoinRule;
}

export interface AnalysisTableJoinSave {
  readonly candidateId: string;
  readonly status: "pending" | "adopted";
}

export interface AnalysisTableJoinSource extends AnalysisTableJoinVersion {
  readonly name: string;
  readonly newerRevisionId: string | null;
}

export interface AnalysisTableJoinVersionLabel extends AnalysisTableJoinVersion {
  readonly name: string;
  readonly version: number;
}

export interface AnalysisTableJoinAnalysisChoices {
  readonly versions: readonly (AnalysisTableJoinSource & {
    readonly reference: AnalysisTableJoinVersionLabel;
  })[];
  readonly unavailable: readonly (AnalysisTableJoinVersion & { readonly name: string; readonly reason: string })[];
}

export interface AnalysisTableJoinReferenceRow {
  readonly referenceRecord: number;
  readonly key: string;
  readonly truncated: boolean;
}

export type AnalysisTableJoinImpactChange = "gained" | "lost" | "changed" | "unchanged";
export type AnalysisTableJoinImpactFilter = "changed" | "unchanged" | "all";

export interface AnalysisTableJoinReferenceChoices {
  readonly versions: readonly (AnalysisTableJoinVersion & {
    readonly version: number;
    readonly name: string;
    readonly current: boolean;
  })[];
}

export interface AnalysisTableJoinImpactText {
  readonly value: string;
  readonly truncated: boolean;
}

export interface AnalysisTableJoinImpactSide {
  readonly referenceRecord: number | null;
  readonly values: readonly AnalysisTableJoinImpactText[] | null;
}

export interface AnalysisTableJoinImpactSelection {
  readonly observationRecord: number;
  readonly column: number;
}

export interface AnalysisTableJoinReferenceImpact {
  readonly observation: AnalysisTableJoinSource;
  readonly oldReference: AnalysisTableJoinSource;
  readonly newReference: AnalysisTableJoinSource;
  readonly columns: readonly string[];
  readonly counts: Readonly<Record<AnalysisTableJoinImpactChange | "observationRows", number>>;
  readonly rowFilter: AnalysisTableJoinImpactFilter;
  readonly rowTotal: number;
  readonly offset: number;
  readonly rows: readonly {
    readonly observationRecord: number;
    readonly key: AnalysisTableJoinImpactText;
    readonly change: AnalysisTableJoinImpactChange;
    readonly before: AnalysisTableJoinImpactSide;
    readonly after: AnalysisTableJoinImpactSide;
  }[];
  readonly confirmationDigest: string | null;
  readonly detail: (AnalysisTableJoinImpactSelection & {
    readonly before: string | null;
    readonly after: string | null;
  }) | null;
}

export interface AnalysisTableJoinPreview {
  readonly schemaVersion: "1.0.0";
  readonly kind: "exact_text_many_to_one_left";
  readonly status: "ready" | "conflict" | "output_limit_exceeded";
  readonly confirmationDigest: string | null;
  readonly rule: AnalysisTableJoinRule;
  readonly observation: AnalysisTableJoinSource;
  readonly reference: AnalysisTableJoinSource;
  readonly output: AnalysisTableJoinSource | null;
  readonly counts: {
    readonly observationRows: number;
    readonly referenceRows: number;
    readonly matchedRows: number;
    readonly unmatchedRows: number;
    readonly emptyKeyRows: number;
    readonly unusedReferenceRows: number;
  };
  readonly offset: number;
  readonly rowTotal: number;
  readonly rows: readonly {
    readonly observationRecord: number;
    readonly referenceRecord: number | null;
    readonly status: "matched" | "matched_empty_value" | "unmatched" | "empty_key" | "duplicate_reference_key";
    readonly key: string;
    readonly attachedValues: readonly string[] | null;
    readonly truncated: boolean;
  }[];
  readonly conflictOffset: number;
  readonly conflictTotal: number;
  readonly conflicts: readonly AnalysisTableJoinReferenceRow[];
  readonly unusedOffset: number;
  readonly unusedReferences: readonly AnalysisTableJoinReferenceRow[];
  readonly sourceRecord: (AnalysisTableJoinRecordSelection & {
    readonly cells: readonly { readonly column: string; readonly value: string; readonly truncated: boolean }[];
  }) | null;
}
