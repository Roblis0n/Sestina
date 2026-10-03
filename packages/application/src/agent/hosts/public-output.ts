import { agentFail } from "@sestina/core";

/** Check assembled and decoded public data, never just a single wire delta.
 * Nested JSON candidate text is decoded for this check without changing it. */
export function assertHostPublicOutput(
  value: unknown,
  credential: string | undefined,
): void {
  if (!credential) return;
  const secret = credential.normalize("NFC"),
    pending: unknown[] = [value];
  let visited = 0;
  while (pending.length) {
    if (++visited > 65536) agentFail("host_secret_output_rejected");
    const current = pending.pop();
    if (typeof current === "string") {
      if (
        current.includes(credential) ||
        current.normalize("NFC").includes(secret)
      )
        agentFail("host_secret_output_rejected");
      try {
        const decoded: unknown = JSON.parse(current);
        if (decoded !== current) pending.push(decoded);
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "host_secret_output_rejected"
        )
          throw error;
      }
    } else if (current && typeof current === "object") {
      for (const [key, entry] of Object.entries(current)) {
        pending.push(key, entry);
      }
    }
  }
}
