import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { delegate, models, taskSchema } from './worker.js';

export function createMcp({ signal, provider } = {}) {
  const server = new McpServer({ name: 'codex-sidekick', version: '1.0.0' });
  const result = data => ({ structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] });
  server.registerTool('list_models', { description: 'List configured model IDs; an empty list means use the Codex default.' }, () => result({ models: models() }));
  server.registerTool('delegate_to_codex', {
    description: 'Ask a Codex worker to review, plan or answer using the task and context you provide. Sends input to the configured provider.',
    inputSchema: taskSchema.shape,
  }, async (input, context) => result(await delegate(input, signal ? AbortSignal.any([signal, context.signal]) : context.signal, provider)));
  return server;
}
