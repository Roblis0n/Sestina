# Format 037: Pi task analysis

037 is a format gate over the existing Run/Grant/record tables. Base Kernel
format remains 25. Migrations 026–036 retain their original implementations;
037 performs no DDL or rewrite. The current migration, backup, restore and
read-only paths recognize 37; a writer capped at 36 must reject it before writes.

The opt-in single managed Windows Pi task adds `propose_analysis`,
`execute_analysis` and `read_analysis`. Other Hosts and team analysis are outside
this increment. Existing manual AnalysisJob start and its Run ownership remain
unchanged. The Pi path uses the parent's coordinator/fence and the existing
analysis backend; it does not claim the Run again or create a second scheduler.

`analysis_plan` is a runtime-owned public message. Its product-generated ID
hashes project, parent Run, task, agent, direction, grant/revocation, scope,
immutable input revision/digests, parser/snapshot, method/variables/processing,
dictionary, selected source, executable code digest, probed runtime identity,
isolation profile, resource limits and fixed expected outputs. An
`analysis_approval` is a user-owned message binding exactly that plan and digest.
It is created only by the main-owned TrustedKernelCommands confirmation path.
The model supplies neither an approved flag nor paths, commands or environment.
Changed input, method, code, environment or expanded scope needs a new binding;
an unchanged valid plan reuses its approval across explicit continuation.

The `analysis:<planId>` tool attempt reserves and observes actual execution in
the same parent ledger. Only one execution owner exists. Eight jobs reserve at
most 40,000 ms of analysis and 64 managed artifacts; each uses the existing
256 MiB, four CPU seconds, five-second, single-process profile and four output
slots. Parent request/tool/candidate/token/network/time limits still apply.
Known elapsed time, unknown jobs and artifacts accumulate across recovery.
Unknown execution retains reservation and cannot run again automatically.
Observed execution with interrupted publication republishes verified artifacts
only. Pause, cancel, revoke, direction change and quiescent close revoke the
parent fence and stop the owned Python Job through its existing native handle.

Result reads resolve a persisted attempt, validate its input/code/execution
identity and artifact digest, and check the job-specific managed candidate's
direction, source refs, digest and bytes. A same-name, same-digest candidate
from another publication cannot supply the result reference. Imported
Notebook counts/outputs, model numbers and exit zero are insufficient evidence.
The retained script, generated unexecuted Notebook, JSON/CSV/TXT outputs,
execution manifest and reproduction package inherit all input source refs.
Product provenance is appended to interpretation candidates before pending
Review; the user remains the only research authority.

Local approval grants no outbound permission. Source refs are reconstructed
before reserving tools and restored into the existing request broker. All
derived output, code, summaries and safe errors inherit the parent's input
permission; uncovered content blocks the subsequent request and remains local.

The current implementation/evidence entry is
[agent-cycle status](../agent-cycle/IMPLEMENTATION-STATUS.md).
