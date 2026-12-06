import { createServer } from 'node:http';
import { serve } from '@hono/node-server';
import { config } from './config.js';
import { createApp } from './app.js';
import { runtimeEnv } from './runtime-env.js';
import { delegate } from './worker.js';
import { sessionDelegate } from './codex-sessions.js';
import type { Delegate } from './config.js';
import { delegationDiagnostic } from './delegation-error.js';

const loggedPaths = new Set([
  '/',
  '/healthz',
  '/dashboard.css',
  '/dashboard.js',
  '/mcp',
  '/api/models',
  '/api/models/catalog',
  '/api/delegate',
]);

export async function listen() {
  const env = runtimeEnv(process.env);
  const settings = config(env, false);
  if (!settings.enabled)
    throw new Error('HTTP MCP is disabled. Set SIDEKICK_HTTP_ENABLED=true to enable it.');
  const shutdown = new AbortController();
  const logged =
    (run: Delegate): Delegate =>
    async (task, signal) => {
      const start = performance.now();
      let outcome = 'failed';
      let code: string | undefined;
      try {
        const result = await run(task, signal);
        outcome = 'completed';
        return result;
      } catch (error) {
        code = delegationDiagnostic(error).code;
        throw error;
      } finally {
        console.error(
          JSON.stringify({
            event: 'delegation',
            outcome,
            code,
            durationMs: Math.round(performance.now() - start),
          }),
        );
      }
    };
  const app = createApp(
    settings,
    logged((task, signal) => delegate(task, signal, settings, settings.models)),
    shutdown.signal,
    logged(sessionDelegate(shutdown.signal, settings, settings.models)),
  );
  const server = serve(
    {
      fetch: async (request) => {
        const start = performance.now();
        const response = await app.fetch(request);
        const path = new URL(request.url).pathname;
        console.error(
          JSON.stringify({
            event: 'http_request',
            route: loggedPaths.has(path) ? path : 'other',
            status: response.status,
            durationMs: Math.round(performance.now() - start),
          }),
        );
        return response;
      },
      hostname: env.HOST ?? '127.0.0.1',
      port: Number(env.PORT ?? 3000),
      createServer,
      serverOptions: { requestTimeout: 15000, headersTimeout: 10000 },
      overrideGlobalObjects: false,
    },
    (info) => console.error(`Codex Sidekick HTTP listening on port ${info.port}`),
  );
  const stop = () => {
    shutdown.abort();
    server.close();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  server.once('close', () => {
    shutdown.abort();
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
  });
  return server;
}
