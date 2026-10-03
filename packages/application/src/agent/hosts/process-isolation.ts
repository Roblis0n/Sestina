/** PID ownership alone is not an execution boundary. The former PID-only launch
 * helper is retired; all probes and Runs use the same mandatory file/process/
 * network confinement, immutable runtime snapshots and same-profile probes. */
export { hostExecutionIsolationIdentity } from "./execution-isolation.js";
