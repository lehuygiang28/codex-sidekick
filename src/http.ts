import { createServer } from 'node:http';
import { serve } from '@hono/node-server';
import { config } from './config.js';
import { createApp } from './app.js';
import { runtimeEnv } from './runtime-env.js';
import { delegate } from './worker.js';

export async function listen() {
  const env = runtimeEnv(process.env);
  const settings = config(env, false);
  if (!settings.enabled)
    throw new Error('HTTP MCP is disabled. Set SIDEKICK_HTTP_ENABLED=true to enable it.');
  const shutdown = new AbortController();
  const app = createApp(
    settings,
    (task, signal) => delegate(task, signal, settings, settings.models),
    shutdown.signal,
  );
  const server = serve(
    {
      fetch: app.fetch,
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
