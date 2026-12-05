import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

interface Delegation {
  list: () => { paused: boolean; routes: { alias: string; model: string }[] };
  run: (alias: string, task: string, context: string | undefined, signal: AbortSignal) => Promise<{
    alias: string; requestedModel: string; reportedModel?: string; text: string;
  }>;
}

const routeListSchema = {
  paused: z.boolean(),
  routes: z.array(z.object({ alias: z.string(), model: z.string() })),
};

const delegationResultSchema = {
  alias: z.string(),
  requestedModel: z.string(),
  reportedModel: z.string().optional(),
  text: z.string(),
};

function toolResult(data: Record<string, unknown>) {
  return { structuredContent: data, content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}

export async function startDelegationServer(delegation: Delegation) {
  const token = randomBytes(32).toString('hex');
  const path = `/mcp/${token}`;
  const expectedPath = Buffer.from(path);
  const lifetime = new AbortController();
  const server = createServer(async (request, response) => {
    if (request.headers.host !== `127.0.0.1:${port}` || request.headers.origin) {
      response.writeHead(403).end();
      return;
    }
    const suppliedPath = Buffer.from(request.url?.split('?')[0] ?? '');
    if (suppliedPath.length !== expectedPath.length || !timingSafeEqual(suppliedPath, expectedPath)) {
      response.writeHead(404).end();
      return;
    }
    if (request.method !== 'POST') {
      response.writeHead(405, { Allow: 'POST' }).end();
      return;
    }

    const mcp = new McpServer({ name: 'cursor-codex-connector', version: '1.0.0' });
    const connection = new AbortController();
    mcp.registerResource('enabled-routes', 'ccc://routes/enabled', {
      title: 'Enabled model routes',
      description: 'Current enabled Connector routes in dashboard order. Empty while routing is paused.',
      mimeType: 'application/json',
    }, (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(delegation.list()) }],
    }));
    mcp.registerPrompt('ccc-delegate', {
      title: 'Delegate a task via the model gateway',
      description: 'Prepare a delegation request while keeping the current Cursor model as the main agent.',
      argsSchema: { task: z.string().trim().min(1).max(12_000), route: z.string().trim().min(1).max(256).optional() },
    }, ({ task, route }) => ({
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: 'Keep the current Cursor model as the main agent. Call list_routes on cursor-codex-connector before delegating. '
            + (route ? 'Use the requested route only if enabled and unambiguous. ' : 'Choose an enabled route suitable for the task. ')
            + 'Call delegate_to_gpt with the exact alias and only the context needed. If no eligible route is available, report that without substituting a gateway. '
            + 'Use the result as a second opinion.\n\nRequest: ' + JSON.stringify({ task, route }),
        },
      }],
    }));
    mcp.registerTool('list_routes', {
      description: 'List enabled model routes saved in Cursor Codex Connector, in dashboard order. Returns no routes when routing is paused.',
      outputSchema: routeListSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    }, () => toolResult(delegation.list()));
    mcp.registerTool('delegate_to_gpt', {
      description: 'Ask a model on an enabled route for a second opinion, plan, or review. Use a saved alias from list_routes. Sends the task and supplied context to the configured endpoint and upstream model; cannot read files or run tools.',
      inputSchema: {
        route: z.string().trim().min(1).max(256),
        task: z.string().trim().min(1).max(12_000),
        context: z.string().max(48_000).optional(),
      },
      outputSchema: delegationResultSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    }, async ({ route, task, context }, { signal }) => {
      const result = await delegation.run(route, task, context, AbortSignal.any([signal, lifetime.signal, connection.signal]));
      return toolResult(result);
    });

    // Stateless JSON responses work with Cursor's Streamable HTTP client without an SSE session.
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    response.once('close', () => {
      if (!response.writableFinished) connection.abort();
      void mcp.close().catch(() => {});
    });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(request, response);
    } catch {
      if (!response.headersSent) response.writeHead(500).end();
      else if (!response.writableEnded) response.destroy();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Could not start the local model gateway MCP server.');
  }
  const { port } = address;
  return {
    config: { url: `http://127.0.0.1:${port}${path}` },
    dispose() {
      lifetime.abort();
      server.close();
      server.closeAllConnections();
    },
  };
}
