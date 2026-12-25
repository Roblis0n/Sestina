export class ResearchRoomApiError extends Error {
  readonly code: string;
  readonly recoverable: boolean;
  constructor(
    code: string,
    message: string,
    recoverable = true,
    readonly reasons: readonly string[] = [],
    readonly changedObjects: readonly {
      kind: string;
      id: string;
      version: number;
    }[] = [],
  ) {
    super(message);
    this.name = "ResearchRoomApiError";
    this.code = code;
    this.recoverable = recoverable;
  }
}
