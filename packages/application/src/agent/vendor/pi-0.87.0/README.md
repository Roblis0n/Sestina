Pi agent-core 0.87.0, MIT, from https://github.com/earendil-works/pi/tree/v0.87.0/packages/agent/src.

`agent-loop.ts` and `stream-fn.ts` are the supplied 0.87.0 source snapshot. Only
relative TypeScript import extensions were changed to `.js` for Sestina's compiler,
and three already length-guarded array accesses gained non-null assertions for
Sestina's `noUncheckedIndexedAccess` setting (no runtime behavior change).
An inline lint directive suppresses Sestina-specific style/type lint rules in the
unchanged upstream algorithm; compiler checks still apply. The upstream LICENSE is retained. Types use the pinned public package contract.

The public package root was evaluated first: its re-exports retain harness tools,
including bash, in the production bundle (807,136 bytes in the isolated probe).
This narrow source integration keeps the real Pi loop and its public injection
contract without those unrelated runtime initializers. Sestina always supplies a
RequestBroker stream function, sequential ToolBroker tools and an awaited event
sink. It never configures or uses the upstream global fallback stream function.
No upstream CLI, provider runtime, telemetry emitter, storage or harness is used.
