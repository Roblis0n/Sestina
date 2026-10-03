# Adoption and evidence classification audit

This small offline audit closes the exact W25-T01/T02 and W26-T01 classification scenarios. It does not add a product runtime, model call, source crawler, or acceptance authority.

## Adoption records

The input fields are those already used by `docs/agent-cycle/one-shot/host-adoption-register.json`. The tool preserves the original product, metric, period, population, geography, paid-only scope, publisher, method, publication date, URL, and missing value.

Only an explicitly exact numeric value, recognized user/share metric, known population/denominator/method, precise completed measurement period and non-future publication can enter a comparable group. The comparison key contains metric, measurement start/end, population, geography, paid-only scope, publisher and method. Only groups of at least two rank; other values remain unranked. Unknown stays null. MAU, paid companies, stars and survey percentage are never one ranking. A recent publication of older measurements keeps the older period visible.

This checks supplied record structure, not whether the publisher's claim is true. It never fetches a source or treats free-text `comparability` as permission to rank.

Run the current actual register audit:

    node researchbench/linux-continuation/audit-evidence.mjs --adoption docs/agent-cycle/one-shot/host-adoption-register.json

## Existing W26 evidence records

`auditEvidenceRecord` first reuses `validateRecord` from `score.mjs`; the existing W26 record schema is unchanged. It then hashes actual provided report bytes and compares the claimed class, origin, current/historical flag, source commit, complete source-tree digest, input digest and execution time with a separately maintained local report ledger. Current records must also match the independently selected current source and runtime environment (platform, architecture, node). Titles and record IDs confer no authority. Different provenance for the same registered hash is ambiguous and rejected.

The local ledger is a reconciliation input, not an authentication system. Even a caller who fabricates an entire matching live-Host ledger gets `unverified_live_claim`, `executionAttested:false`, `countsAsCurrent:false`, and `semanticValue:not_evaluated`. Nonempty fields, hashes and a supplied proof cannot establish real execution. Unexecuted real-Host records stay `not_run`; no live positive has been fabricated.

Run the normal/negative cases:

    node --test researchbench/linux-continuation/tests/evidence-audit.test.mjs

They cover mixed adoption units, unknown/approximate values, mismatched denominators, old measurements in new publications, future/undated data, the current source register, old/static/FakeRuntime/unexecuted-real categories, a copied old report renamed and relabelled, fake-origin promotion, populated fake live proof, and raw-byte/source/environment/ambiguous-ledger mismatches. These node tests are separate from public Vitest and the existing 14 scoring tests. Their success does not establish research value or real Host acceptance.
