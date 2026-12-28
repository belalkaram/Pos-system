// Minimal MCP SDK v2 runtime verification helper for M0 bundle/smoke checks.
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import * as z from 'zod/v4';

export function verifyMcpSdkRuntime() {
  const pingInputSchema = z.object({ ok: z.boolean().optional() }).strict();
  const validParse = pingInputSchema.safeParse({ ok: true });
  const strictReject = pingInputSchema.safeParse({ extra: 1 });
  if (!validParse.success || strictReject.success) {
    throw new Error('zod/v4 strict schema validation check failed');
  }

  const handler = createMcpHandler(
    () => {
      const server = new McpServer({ name: 'smart-accountant-pos-mcp', version: '2.5.0' });
      server.registerTool(
        'ping',
        {
          description: 'Read-only health check tool for SDK bundle verification.',
          inputSchema: pingInputSchema,
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        },
        async ({ ok }) => ({
          content: [{ type: 'text', text: JSON.stringify({ ok: ok ?? true }) }],
        }),
      );
      return server;
    },
    { legacy: 'stateless', responseMode: 'json' },
  );

  const nodeHandler = toNodeHandler(handler);
  return {
    ok: true as const,
    handlerType: typeof nodeHandler,
  };
}
