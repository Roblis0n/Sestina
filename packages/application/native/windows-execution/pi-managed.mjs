// Sestina-owned adapter for the pinned Pi coding-agent 1.12.0 public extension
// API (source 145f6b3a1f9239e82e587ad60a17290227ae1b55). No upstream code copied.
// Its bytes are included in the consent-bound Windows runtime digest.
// Explicit --tools allowlist with --no-extensions --no-builtin-tools.
export default async function (pi) {
  const bridge = globalThis.__sestinaManagedPi;
  if (typeof bridge !== 'function') throw Error('managed_transport_required');
  const definitions = await bridge('configure', null);
  for (const definition of definitions) pi.registerTool({ ...definition, label: definition.name, executionMode: 'sequential',
    async execute(id, args, signal) {
      signal?.throwIfAborted();
      const text = await bridge('tool', { id, name: definition.name, arguments: args });
      return { content: [{ type: 'text', text }], details: null };
    },
  });
  pi.on('context_with_system', async () => ({ messages: await bridge('context', null) }));
  pi.on('before_provider_request', async () => await bridge('payload', null));
  pi.on('message_end', async event => {
    const m = event.message;
    if (m.role !== 'assistant') return;
    // Hidden reasoning, signatures, raw SDK errors and provider metadata never
    // enter the parent bridge or its checkpoint. Only public structured output.
    await bridge('assistant', {
      text: m.content.filter(c => c.type === 'text').map(c => c.text).join(''),
      calls: m.content.filter(c => c.type === 'toolCall').map(c => ({ id: c.id, name: c.name, arguments: c.arguments })),
      finish: m.stopReason, tokens: m.usage?.totalTokens ?? null,
    });
  });
}
