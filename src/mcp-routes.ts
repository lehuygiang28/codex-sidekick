import { Hono, type MiddlewareHandler } from 'hono';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Config, Delegate } from './config.js';
import { createMcp } from './mcp.js';
import { delegationDiagnostic } from './delegation-error.js';

export function mcpRoutes(
  { models, mode }: Config,
  delegate: Delegate,
  requestSignal: (signal: AbortSignal) => AbortSignal,
  limitBody: MiddlewareHandler,
) {
  return new Hono()
    .post('/', limitBody, async (c) => {
      if (
        c.req.header('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json'
      )
        return c.text('Expected application/json.', 415);
      let parsedBody: unknown;
      try {
        parsedBody = await c.req.json();
      } catch {
        return c.json(
          { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } },
          400,
        );
      }
      // The SDK returns a thrown message as isError text, outside the success outputSchema.
      const mcp = createMcp(
        models,
        async (input, signal) => {
          try {
            return await delegate(input, signal);
          } catch (error) {
            throw new Error(JSON.stringify(delegationDiagnostic(error)), { cause: error });
          }
        },
        requestSignal(c.req.raw.signal),
        mode,
      );
      const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
      try {
        await mcp.connect(transport);
        return await transport.handleRequest(c.req.raw, { parsedBody: parsedBody ?? false });
      } finally {
        await mcp.close();
      }
    })
    .all('/', (c) => c.text('Method not allowed.', 405, { Allow: 'POST' }));
}
