import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { mcpTaskSchema, sessionIdSchema, type Delegate } from './config.js';

export function createMcp(
  models: string[],
  delegate: Delegate,
  signal: AbortSignal,
  mode = 'Codex CLI',
) {
  const server = new McpServer({ name: 'codex-sidekick', version: '1.0.0' });
  const result = (data: Record<string, unknown>) => ({
    structuredContent: data,
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  });
  server.registerTool(
    'list_models',
    {
      description: 'List configured model IDs; an empty list means use the Codex default.',
      outputSchema: { models: z.array(z.string()) },
    },
    () => result({ models }),
  );
  server.registerTool(
    'delegate_to_codex',
    {
      description: `Ask a model to review, plan or answer. Uses ${mode} with the configured provider. On Codex CLI servers, omit sessionId to start a new conversation or pass a returned sessionId to continue it.`,
      inputSchema: mcpTaskSchema.shape,
      outputSchema: {
        requestedModel: z.string().nullable(),
        text: z.string(),
        sessionId: sessionIdSchema.optional(),
      },
    },
    async (input, context) =>
      result(await delegate(input, AbortSignal.any([signal, context.signal]))),
  );
  return server;
}
